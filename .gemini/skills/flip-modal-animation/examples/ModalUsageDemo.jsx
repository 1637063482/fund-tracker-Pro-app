import React, { useState } from 'react';
import { AnimatedModal } from './AnimatedModal';

export function ModalUsageDemo() {
  const [isEditOpen, setEditOpen] = useState(false);
  const [isConfirmOpen, setConfirmOpen] = useState(false);
  const [triggerRect, setTriggerRect] = useState(null);
  const [confirmTriggerRect, setConfirmTriggerRect] = useState(null);
  const [openRequest, setOpenRequest] = useState(0);

  const handleOpenEdit = (event) => {
    setTriggerRect(event.currentTarget.getBoundingClientRect());
    setOpenRequest(req => req + 1);
    setEditOpen(true);
  };

  const handleOpenNestedConfirm = (event) => {
    setConfirmTriggerRect(event.currentTarget.getBoundingClientRect());
    setConfirmOpen(true);
  };

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-6">
      <h1 className="text-2xl font-bold">FLIP Modal Engine Interactive Demo</h1>

      {/* Trigger element: card or button */}
      <div className="p-6 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-between shadow-sm">
        <div>
          <h3 className="font-semibold text-lg">Portfolio Configuration</h3>
          <p className="text-sm text-slate-500">Clicking Edit morphs this row into a full modal.</p>
        </div>
        <button
          type="button"
          onClick={handleOpenEdit}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-full shadow transition-all active:scale-95"
        >
          Edit Portfolio
        </button>
      </div>

      {/* Primary Modal */}
      {isEditOpen && (
        <AnimatedModal
          triggerRect={triggerRect}
          openRequest={openRequest}
          speed={1.0}
          closeMultiplier={2.0}
          onClose={() => setEditOpen(false)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 max-w-xl w-full"
        >
          {(close) => (
            <div className="space-y-4">
              <div className="flex justify-between items-center border-b pb-3">
                <h2 className="text-xl font-bold">Edit Portfolio Settings</h2>
                <button
                  type="button"
                  onClick={close}
                  className="text-slate-400 hover:text-slate-600 text-xl font-mono"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium mb-1">Target Annual Return (%)</label>
                  <input
                    type="number"
                    defaultValue="8.5"
                    className="w-full px-3 py-2 border rounded-lg dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Portfolio Benchmark</label>
                  <select className="w-full px-3 py-2 border rounded-lg dark:bg-slate-800">
                    <option>CSI 300 Index</option>
                    <option>CSI 500 Index</option>
                    <option>China 10Y Bond ETF</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-between items-center pt-4 border-t">
                <button
                  type="button"
                  onClick={handleOpenNestedConfirm}
                  className="text-red-500 text-sm hover:underline"
                >
                  Reset Defaults
                </button>

                <div className="space-x-2">
                  <button
                    type="button"
                    onClick={close}
                    className="px-4 py-2 text-sm rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={close}
                    className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg shadow hover:bg-blue-700"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </div>
          )}
        </AnimatedModal>
      )}

      {/* Nested / Handoff Confirmation Modal */}
      {isConfirmOpen && (
        <AnimatedModal
          triggerRect={confirmTriggerRect}
          zIndex={60}
          onClose={() => setConfirmOpen(false)}
          className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-2xl shadow-2xl p-6 max-w-sm w-full"
        >
          {(closeConfirm) => (
            <div className="space-y-4 text-center">
              <h3 className="text-lg font-bold text-red-600">Confirm Reset?</h3>
              <p className="text-sm text-slate-500">
                This will reset your portfolio parameters to default values.
              </p>
              <div className="flex justify-center space-x-3 pt-2">
                <button
                  type="button"
                  onClick={closeConfirm}
                  className="px-4 py-2 text-sm rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={closeConfirm}
                  className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700"
                >
                  Confirm
                </button>
              </div>
            </div>
          )}
        </AnimatedModal>
      )}
    </div>
  );
}
