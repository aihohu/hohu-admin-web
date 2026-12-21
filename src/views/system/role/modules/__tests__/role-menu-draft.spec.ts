import { effectScope, ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { useRoleMenuDraft } from '../role-menu-draft';

const api = vi.hoisted(() => ({
  fetchGetMenuTree: vi.fn(),
  fetchGetRoleMenuList: vi.fn(),
  fetchUpdateRoleMenu: vi.fn()
}));
vi.mock('@/service/api', () => api);
beforeEach(() => {
  vi.resetAllMocks();
  api.fetchGetMenuTree.mockResolvedValue({
    data: [
      {
        id: 'system',
        label: 'System',
        children: [
          { id: 'read', label: 'Read' },
          { id: 'write', label: 'Write' },
          { id: 'export', label: 'Export' }
        ]
      }
    ]
  });
  api.fetchGetRoleMenuList.mockResolvedValue({ data: ['system', 'read'] });
  api.fetchUpdateRoleMenu.mockResolvedValue({ error: null });
});
it('edits the tree inline and only submits changed grants on explicit save', async () => {
  const scope = effectScope();
  const context = ref('tenant/role');
  const menu = scope.run(() =>
    useRoleMenuDraft(
      () => context.value,
      () => '201'
    )
  )!;
  await flushPromises();
  expect(menu.states.value.get('system')).toEqual({ any: true, all: false });
  menu.toggle('write', true);
  expect(menu.dirty.value).toBe(true);
  expect(api.fetchUpdateRoleMenu).not.toHaveBeenCalled();
  await menu.save();
  expect(api.fetchUpdateRoleMenu).toHaveBeenCalledWith('201', ['system', 'read', 'write']);
  context.value = '';
  await flushPromises();
  menu.toggle('export', true);
  expect(await menu.save()).toBe(false);
  scope.stop();
});
it('keeps an incomplete grant set read-only', async () => {
  api.fetchGetRoleMenuList.mockResolvedValue({ data: ['unknown'] });
  const scope = effectScope();
  const menu = scope.run(() =>
    useRoleMenuDraft(
      () => 'tenant/role',
      () => '201'
    )
  )!;
  await flushPromises();
  expect(menu.loaded.value).toBe(false);
  menu.toggle('read', true);
  expect(await menu.save()).toBe(false);
  scope.stop();
});

it('preserves a separately assigned parent when a button change is undone', async () => {
  api.fetchGetRoleMenuList.mockResolvedValue({ data: ['system'] });
  const scope = effectScope();
  const menu = scope.run(() =>
    useRoleMenuDraft(
      () => 'tenant/role',
      () => '201'
    )
  )!;
  await flushPromises();
  menu.toggle('write', true);
  menu.toggle('write', false);
  expect([...menu.checked.value]).toEqual(['system']);
  expect(menu.dirty.value).toBe(false);
  scope.stop();
});
