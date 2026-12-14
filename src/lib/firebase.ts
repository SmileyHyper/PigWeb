
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendEmailVerification,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';

export type { User } from 'firebase/auth';
import {
  getDatabase,
  get,
  limitToLast,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  remove,
  set,
  update,
  type Database,
  type Unsubscribe,
  type DataSnapshot,
} from 'firebase/database';
import {
  virtualAdd, virtualConnected, virtualCreateKey, virtualReadCollection, virtualRemove,
  virtualSet, virtualUpdate, virtualUpdateMultiple, subscribeVirtualCollection,
  subscribeVirtualPath,
} from './virtual-farm';

const requiredConfig: Record<string, string | undefined> = {
  VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
  VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  VITE_FIREBASE_DATABASE_URL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
};

const config = {
  apiKey: requiredConfig.VITE_FIREBASE_API_KEY,
  authDomain: requiredConfig.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: requiredConfig.VITE_FIREBASE_DATABASE_URL,
  projectId: requiredConfig.VITE_FIREBASE_PROJECT_ID,
  storageBucket: requiredConfig.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: requiredConfig.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: requiredConfig.VITE_FIREBASE_APP_ID,
};

export const missingFirebaseConfig = Object.entries(requiredConfig)
  .filter(([, value]) => !value)
  .map(([name]) => name);
export const firebaseConfigKeys = Object.keys(requiredConfig);
export const firebaseConfigured = missingFirebaseConfig.length === 0;
export const firebaseAuthConfigured = import.meta.env.VITE_FIREBASE_AUTH_ENABLED === 'true';

let app: FirebaseApp | undefined;
let auth: Auth | undefined;
let database: Database | undefined;

if (firebaseConfigured) {
  app = getApps()[0] ?? initializeApp(config);
  auth = getAuth(app);
  database = getDatabase(app);
}

export const firebaseAuth = auth || null;
export const firebaseDatabase = database || null;

export function subscribeToAuth(callback: (user: User | null) => void) {
  return auth ? onAuthStateChanged(auth, callback) : () => undefined;
}

export function signIn(email: string, password: string) {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  return signInWithEmailAndPassword(auth, email, password).then(async (credential) => {
    if (!credential.user.emailVerified) {
      await signOut(auth);
      throw new Error('Please verify your email address using the link we sent before signing in.');
    }
    return credential;
  });
}

export async function signUp(email: string, password: string) {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  const credential = await createUserWithEmailAndPassword(auth, email, password);
  try {
    await sendEmailVerification(credential.user);
  } finally {
    await signOut(auth);
  }
  return credential;
}

export function signInWithGoogle() {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  return signInWithPopup(auth, new GoogleAuthProvider());
}

export async function resetPassword(email: string) {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  await sendPasswordResetEmail(auth, email);
}

export function signOutUser() {
  if (auth) return signOut(auth);
  return Promise.resolve();
}

export function subscribeToPath<T>(
  path: string,
  callback: (value: T | null) => void,
): Unsubscribe {
  if (!database) return subscribeVirtualPath(path, callback) as Unsubscribe;
  return onValue(ref(database, path), (snapshot) => callback(snapshot.val() as T | null), () => {
    callback(null);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('farm-firebase-sync-error'));
  });
}

export function subscribeToConnection(callback: (connected: boolean) => void): Unsubscribe {
  if (!database) return virtualConnected(callback) as Unsubscribe;
  return onValue(ref(database, '.info/connected'), (snapshot) => callback(snapshot.val() === true));
}

export async function addAtPath<T>(path: string, value: T) {
  if (!database) return virtualAdd(path, value);
  const child = push(ref(database, path));
  await set(child, value);
  return child.key;
}

export async function addWithServerTimestamp<T extends Record<string, unknown>>(
  path: string,
  value: T,
  timestampField: 'createdAt' | 'timestamp',
) {
  if (!database) return virtualAdd(path, { ...value, [timestampField]: Date.now() });
  const child = push(ref(database, path));
  await set(child, { ...value, [timestampField]: { '.sv': 'timestamp' } });
  return child.key;
}

export function subscribeToCollection<T extends Record<string, unknown>>(
  path: string,
  callback: (value: Array<T & { id: string }>) => void,
  latestLimitOrOnError?: number | ((error: Error) => void),
  onError?: (error: Error) => void,
): Unsubscribe {
  if (!database) return subscribeVirtualCollection<T>(path, callback, typeof latestLimitOrOnError === 'number' ? latestLimitOrOnError : undefined) as Unsubscribe;
  const collectionRef = ref(database, path);
  const latestLimit = typeof latestLimitOrOnError === 'number' ? latestLimitOrOnError : undefined;
  const errorHandler = typeof latestLimitOrOnError === 'function' ? latestLimitOrOnError : onError;
  const source = latestLimit !== undefined && Number.isInteger(latestLimit) && latestLimit > 0
    ? query(collectionRef, orderByChild('timestamp'), limitToLast(latestLimit))
    : collectionRef;
  return onValue(source, (snapshot: DataSnapshot) => {
    const value = snapshot.val() as Record<string, T> | null;
    callback(value ? Object.entries(value).map(([id, item]) => ({ ...item, id })) : []);
  }, (error) => {
    errorHandler?.(error);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('farm-firebase-sync-error'));
  });
}

export async function readCollection<T extends Record<string, unknown>>(path: string) {
  if (!database) return virtualReadCollection<T>(path);
  const snapshot = await get(ref(database, path));
  const value = snapshot.val() as Record<string, T> | null;
  return value ? Object.entries(value).map(([id, item]) => ({ ...item, id })) : [];
}

export function createPushKey(path: string) {
  if (!database) return virtualCreateKey(path);
  const key = push(ref(database, path)).key;
  if (!key) throw new Error('Could not generate a Firebase record key.');
  return key;
}

export async function updateMultiplePaths(values: Record<string, unknown>) {
  if (!database) return virtualUpdateMultiple(values);
  await update(ref(database), values);
}

export async function initializeDatabase() {
  if (!database) return virtualUpdateMultiple({ 'system/systemStatus': 'ONLINE', 'settings/systemEnabled': true });
  await update(ref(database), {
    'system/systemStatus': 'ONLINE',
    'system/feederStatus': 'IDLE',
    'system/feederStatusReason': 'UNKNOWN',
    'system/rinseStatus': 'IDLE',
    'system/pumpStatus': 'OFF',
    'system/wifiStatus': 'CONNECTED',
    'system/firebaseStatus': 'CONNECTED',
    'system/gsmStatus': 'DISCONNECTED',
    'manualControl/feed': false,
    'manualControl/rinse': false,
    'settings/lowFeedThreshold': 20,
    'settings/containerHeightCm': 40,
    'settings/emptyDistanceCm': 45,
    'settings/fullDistanceCm': 5,
    'settings/feederMaxRuntimeSec': 15,
    'settings/pumpMaxRuntimeSec': 60,
    'settings/systemEnabled': true,
    'settings/timezone': 'Asia/Manila',
  });
}

export async function updateAtPath(path: string, value: Record<string, unknown>) {
  if (!database) return virtualUpdate(path, value);
  await update(ref(database, path), value);
}

export async function setAtPath<T>(path: string, value: T) {
  if (!database) return virtualSet(path, value);
  await set(ref(database, path), value);
}

export async function removeAtPath(path: string) {
  if (!database) return virtualRemove(path);
  await remove(ref(database, path));
}
