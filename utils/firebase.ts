import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// Check if Firebase config has real values (not placeholders)
export const firebaseEnabled = !String(firebaseConfig.projectId || '').startsWith('remixed');

let app: ReturnType<typeof initializeApp> | null = null;
let _db: ReturnType<typeof getFirestore> | null = null;
let _auth: ReturnType<typeof getAuth> | null = null;

if (firebaseEnabled) {
  app = initializeApp(firebaseConfig);
  _db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  _auth = getAuth(app);
}

export const db = _db!;
export const auth = _auth!;

export const validateConnection = async () => {
  if (!firebaseEnabled) {
    console.log("Firebase not configured — running in local-only mode.");
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    }
  }
};
