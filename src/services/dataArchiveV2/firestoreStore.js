// 数据归档 V2 Firestore 适配器：把版本仓储的路径操作映射到 Firebase SDK
import { doc, getDoc, setDoc } from 'firebase/firestore';

export const createFirestoreArchiveStore = db => ({
  async set(path, value, options = {}) {
    await setDoc(doc(db, ...String(path).split('/').filter(Boolean)), value, options.merge ? { merge: true } : undefined);
  },
  async get(path) {
    const snapshot = await getDoc(doc(db, ...String(path).split('/').filter(Boolean)));
    return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
  },
});

export const getUserArchiveBasePath = (appId, userId) => `artifacts/${appId}/users/${userId}/data_archive_days`;
