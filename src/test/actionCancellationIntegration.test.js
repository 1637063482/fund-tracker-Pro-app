// AI 动作确认取消时，所有写入路径必须在副作用前失败关闭
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreSpies = vi.hoisted(() => ({
  collection: vi.fn(() => ({ collection: 'collection' })),
  doc: vi.fn(() => ({ doc: 'doc' })),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
  getDocs: vi.fn(async () => ({ empty: true, docs: [] })),
  limit: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
  setDoc: vi.fn(async () => undefined),
  updateDoc: vi.fn(async () => undefined),
  where: vi.fn(),
}));

vi.mock('firebase/firestore', () => firestoreSpies);
vi.mock('../config/firebase', () => ({ db: {}, appId: 'test-app' }));
vi.mock('../utils/ai', () => ({ chatWithPortfolioAI: vi.fn() }));

// ---
import {
  dispatchAction,
  handleFofDictWrite,
  handleDataConfirmation,
  handleLedgerTransaction,
  handleMemoWrite,
  handleScoreRecord,
  handleTodoCRUD,
} from '../components/Chat/actionHandlers';

const makeAbortedSignal = () => {
  const controller = new AbortController();
  controller.abort(new DOMException('cancelled', 'AbortError'));
  return controller.signal;
};

const user = { uid: 'user-1' };

beforeEach(() => {
  Object.values(firestoreSpies).forEach(spy => spy.mockClear());
  firestoreSpies.setDoc.mockResolvedValue(undefined);
  firestoreSpies.updateDoc.mockResolvedValue(undefined);
  firestoreSpies.getDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
  firestoreSpies.getDocs.mockResolvedValue({ empty: true, docs: [] });
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ contents: '{}' }) })));
});

afterEach(() => vi.unstubAllGlobals());

describe('action cancellation', () => {
  it.each([
    ['memo', () => handleMemoWrite({ action: { target: 'fund-1' }, user, signal: makeAbortedSignal() })],
    ['fof', () => handleFofDictWrite({ action: { fundCode: 'fund-1' }, user, formData: {}, signal: makeAbortedSignal() })],
    ['ledger', () => handleLedgerTransaction({ action: { fundCode: 'fund-1', actionType: 'buy', amount: 10 }, formData: {}, user, settings: {}, signal: makeAbortedSignal() })],
    ['score', () => handleScoreRecord({ action: { date: '2026-08-21' }, user, signal: makeAbortedSignal() })],
  ])('does not start %s Firestore writes after cancellation', async (_name, run) => {
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
    expect(firestoreSpies.updateDoc).not.toHaveBeenCalled();
    expect(firestoreSpies.getDocs).not.toHaveBeenCalled();
  });

  it.each(['add', 'update', 'delete'])('does not invoke todo %s callbacks after cancellation', async manageType => {
    const callbacks = {
      onAddTodo: vi.fn(),
      onUpdateTodo: vi.fn(),
      onDeleteTodo: vi.fn(),
    };
    const action = manageType === 'add'
      ? { fundCode: 'fund-1', fundName: 'Fund', manageType }
      : { id: 'todo-1', fundCode: manageType === 'update' ? 'fund-1' : undefined, manageType };

    await expect(handleTodoCRUD({ action, ...callbacks, signal: makeAbortedSignal() }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(callbacks.onAddTodo).not.toHaveBeenCalled();
    expect(callbacks.onUpdateTodo).not.toHaveBeenCalled();
    expect(callbacks.onDeleteTodo).not.toHaveBeenCalled();
  });

  it('does not mark an action completed when cancellation happens after its write', async () => {
    const controller = new AbortController();
    firestoreSpies.setDoc.mockImplementationOnce(async () => {
      controller.abort(new DOMException('cancelled', 'AbortError'));
    });
    const setMessages = vi.fn();

    await expect(dispatchAction(
      { toolType: 'memo', cardId: 'card-1', target: 'fund-1' },
      {},
      { user, setMessages, signal: controller.signal },
    )).rejects.toMatchObject({ name: 'AbortError' });

    expect(firestoreSpies.setDoc).toHaveBeenCalledOnce();
    expect(setMessages).not.toHaveBeenCalled();
  });

  it('does not queue an OCR completion after cancellation before React applies the update', async () => {
    const controller = new AbortController();
    const queuedUpdates = [];
    const setMessages = vi.fn(updater => queuedUpdates.push(updater));

    await handleDataConfirmation({
      action: { cardId: 'card-ocr', fileName: 'empty.pdf' },
      formData: { extractedText: '   ' },
      setMessages,
      user,
      activeConvId: 'conv-1',
      signal: controller.signal,
    });

    controller.abort(new DOMException('cancelled', 'AbortError'));
    const initial = [{ isAction: true, actions: [{ cardId: 'card-ocr', status: 'pending' }] }];
    expect(queuedUpdates).toHaveLength(2);
    expect(queuedUpdates[0](initial)).toEqual(initial);
    expect(queuedUpdates[1](initial)).toEqual(initial);
  });
});
