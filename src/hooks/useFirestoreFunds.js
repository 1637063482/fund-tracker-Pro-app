// Hook: Firestore funds management
import { useState, useEffect } from 'react';
import { fundsDao } from '../services/firestoreDao';
import { db } from '../config/firebase';
import { buildFundSavePayload } from '../utils/backupExport';

export function useFirestoreFunds(user) {
  const [funds, setFunds] = useState([]);
  const [fundNavs, setFundNavs] = useState({});
  const [fetchingNavCodes, setFetchingNavCodes] = useState({});
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  useEffect(() => {
    if (!user || !db) return;
    const unsub = fundsDao.getAll(user.uid, (data) => {
      setFunds(data);
    });
    return () => unsub();
  }, [user]);

  const handleSaveFund = async (fund) => {
    if (!user || !db) return;
    const fundId = fund.id || Date.now().toString();
    const payload = buildFundSavePayload(fund, fundNavs);
    try { await fundsDao.save(user.uid, fundId, payload); }
    catch (err) { console.error('保存失败', err); }
  };

  const handleDeleteFund = async (id) => {
    if (!user || !db) return;
    setDeleteConfirm({ id });
  };

  const confirmDeleteFund = async () => {
    if (!deleteConfirm || !user || !db) return false;
    try {
      await fundsDao.delete(user.uid, deleteConfirm.id);
      setDeleteConfirm(null);
      return true;
    } catch (error) {
      console.error('删除资产失败:', error);
      return false;
    }
  };

  return { funds, fundNavs, setFundNavs, fetchingNavCodes, setFetchingNavCodes, handleSaveFund, handleDeleteFund, deleteConfirm, setDeleteConfirm, confirmDeleteFund };
}
