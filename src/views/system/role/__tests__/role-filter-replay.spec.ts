import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RoleList from '../index.vue';
import RoleSearch from '../modules/role-search.vue';

const api = vi.hoisted(() => ({ list: vi.fn(), cache: vi.fn() }));
vi.mock('@/service/api', () => ({ fetchGetRoleList: api.list }));
vi.mock('@/service/api/ai', () => ({ fetchAiQueryCache: api.cache }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { ai_query_id: 'card-disabled-roles' } }),
  onBeforeRouteLeave: vi.fn()
}));
vi.mock('@/locales', () => ({ $t: (key: string) => key, localizedText: (key: string) => key }));
vi.mock('@/hooks/business/auth', () => ({ useAuth: () => ({ hasAuth: () => false, hasSuperAdminAuth: () => false }) }));
vi.mock('@/store/modules/auth', async () => {
  const { reactive } = await import('vue');
  const auth = reactive({ userInfo: { userId: '101' }, token: 'test' });
  return { useAuthStore: () => auth };
});
vi.mock('@/store/modules/app', () => ({ useAppStore: () => ({ isMobile: false }) }));
vi.mock('@/service/api/field-policy', () => ({ fieldPolicyRepository: {} }));
vi.mock('../modules/field-policy-drawer.vue', () => ({ default: { template: '<div />' } }));

enableAutoUnmount(afterEach);

function gate() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => {
    open = resolve;
  });
  return { open, promise };
}

function mountReplay(allowed: boolean) {
  const firstPage = gate();
  const card = gate();
  const sent: Api.SystemManage.RoleSearchParams['status'][] = [];
  let canQuery = allowed;
  api.list.mockImplementation(async (params: Api.SystemManage.RoleSearchParams) => {
    // Capture the wire value now. Vue reuses the reactive params object.
    sent.push(params.status);
    if (sent.length === 1) await firstPage.promise;
    return {
      error: null,
      data: {
        records: [],
        current: 1,
        size: 10,
        total: 0,
        fieldPolicy: { read: ['status'], query: canQuery ? ['status'] : [], create: [], update: [], canCreate: false }
      }
    };
  });
  api.cache.mockImplementation(async () => {
    await card.promise;
    return { error: null, data: { filters: { status: '2' } } };
  });
  const page = shallowMount(RoleList, {
    global: { stubs: { NCard: true, NDataTable: true, TableHeaderOperation: true } }
  });
  const search = page.getComponent(RoleSearch);
  function revoke() {
    canQuery = false;
  }
  return { firstPage, card, sent, search, revoke };
}

describe('role status filter replay from an AI card', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([
    { order: 'card first', allowed: true },
    { order: 'permissions first', allowed: true },
    { order: 'card first', allowed: false },
    { order: 'permissions first', allowed: false }
  ])('$order with status query allowed=$allowed', async ({ order, allowed }) => {
    const { firstPage, card, sent, search } = mountReplay(allowed);
    expect(sent).toEqual([null]);
    expect(api.cache).toHaveBeenCalledWith('card-disabled-roles');
    const [first, last] = order === 'card first' ? [card, firstPage] : [firstPage, card];
    first.open();
    await flushPromises();
    if (order === 'card first') expect(sent).not.toContain('2');
    last.open();
    await flushPromises();
    expect(search.props('allowedFields')).toEqual(allowed ? ['status'] : []);
    expect(sent.at(-1)).toBe(allowed ? '2' : null);
    expect(search.props('model').status).toBe(allowed ? '2' : null);
    if (!allowed) expect(sent).toEqual([null]);
  });

  it.each(['card pending', 'permissions pending'])('discards the previous account’s card when %s', async stage => {
    const { useAuthStore } = await import('@/store/modules/auth');
    const auth = useAuthStore();
    const originalId = auth.userInfo.userId;
    const { firstPage, card, search, sent } = mountReplay(true);
    try {
      const [first, last] = stage === 'card pending' ? [firstPage, card] : [card, firstPage];
      first.open();
      await flushPromises();
      auth.userInfo.userId = '102';
      last.open();
      await flushPromises();
      search.vm.$emit('search');
      await flushPromises();
      expect(search.props('allowedFields')).toContain('status');
      expect(search.props('model').status).toBeNull();
      expect(sent).not.toContain('2');
    } finally {
      auth.userInfo.userId = originalId;
    }
  });

  it('clears a previously replayed status on revocation and omits it from the next search', async () => {
    const { firstPage, card, sent, search, revoke } = mountReplay(true);
    firstPage.open();
    await flushPromises();
    card.open();
    await flushPromises();
    expect(sent.at(-1)).toBe('2');
    revoke();
    search.vm.$emit('search');
    await flushPromises();
    expect(search.props('allowedFields')).toEqual([]);
    expect(search.props('model').status).toBeNull();
    const count = sent.length;
    search.vm.$emit('search');
    await flushPromises();
    expect(sent.slice(count)).toEqual([null]);
  });
});
