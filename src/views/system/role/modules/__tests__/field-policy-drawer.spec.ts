import { defineComponent } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { fieldPolicyRepository } from '@/service/api/field-policy';
import FieldPolicyPreview from '../field-policy-preview.vue';
import FieldPolicyDrawer from '../field-policy-drawer.vue';
import DepartmentContactMatrix from '../department-contact-matrix.vue';
import UserListPermissions from '../user-list-permissions.vue';

const dialogs = vi.hoisted(() => ({ warning: vi.fn(), success: vi.fn() }));
const request = vi.hoisted(() => vi.fn());
vi.mock('@/service/request', () => ({ request }));
vi.mock('naive-ui', async importOriginal => ({
  ...(await importOriginal<typeof import('naive-ui')>()),
  useDialog: () => dialogs,
  useMessage: () => dialogs
}));
vi.mock('@/locales', () => ({
  $t: (key: string, params?: { object: string; count: number }) =>
    key === 'fieldPolicy.roleAuditSummary' ? params?.object + ' ' + params?.count : key,
  localizedText: (label: string) => label
}));
const menuApi = vi.hoisted(() => ({
  fetchGetMenuTree: vi.fn(),
  fetchGetRoleMenuList: vi.fn(),
  fetchUpdateRoleMenu: vi.fn()
}));
vi.mock('@/service/api', () => menuApi);
const container = defineComponent({
  template: '<div><slot /><slot name="preview" /></div>'
});
const button = defineComponent({
  props: ['disabled'],
  template: '<button :disabled="disabled"><slot /></button>'
});
const context = {
  catalogDigest: 'catalog',
  headVersion: '1',
  epoch: '1',
  tenantId: '0',
  activeManifestDigest: null,
  candidateManifestDigest: null,
  capabilities: { view: true, edit: true, freeze: false, activate: false }
};
const field = {
  fieldId: 'nickname',
  structural: false,
  bulkEligible: true,
  maskId: null,
  choices: [
    {
      access: { operation: 'read', purpose: 'management.read', use: '' },
      values: ['unset', 'deny', 'plain'],
      safeRecommendation: true
    }
  ]
} as Api.FieldManagement.Field;
function repository(edit = true) {
  const common = {
    ...context,
    capabilities: { ...context.capabilities, edit }
  };
  return {
    catalog: vi.fn().mockResolvedValue({
      ...common,
      objects: [{ objectId: 'system.user', fields: [field] }],
      complete: true,
      nextCursor: null
    }),
    object: vi.fn().mockResolvedValue({
      ...common,
      role: {
        roleId: '201',
        roleName: 'Admin',
        roleCode: 'R_SUPER',
        dataScope: '1'
      },
      objectId: 'system.user',
      bindingVersion: '0',
      listPolicy: { mode: 'restrict_selected', read: [], query: [] },
      listFields: { read: ['nickname'], query: [] },
      listAccesses: [{ fieldId: 'nickname', access: field.choices[0].access }],
      actionGrants: { read: true },
      rules: []
    }),
    manifest: vi.fn().mockResolvedValue({
      ...common,
      items: [],
      candidateManifestId: null,
      readyUntil: null,
      canReady: false,
      canActivate: false,
      activationBlockers: ['QUALIFICATION_REQUIRED']
    }),
    preview: vi.fn(),
    publish: vi.fn(),
    savePermissions: vi.fn(),
    roles: vi.fn(),
    previewDefaults: vi.fn(),
    confirmDefaults: vi.fn(),
    previewManifest: vi.fn(),
    build: vi.fn(),
    ready: vi.fn(),
    activate: vi.fn(),
    freeze: vi.fn(),
    receipt: vi.fn()
  };
}
async function render(
  edit = true,
  canMenu = false,
  repo = repository(edit),
  adapter: typeof fieldPolicyRepository = repo,
  maintenance = true
) {
  const stubs = Object.fromEntries(
    [
      'Drawer',
      'DrawerContent',
      'Spin',
      'Space',
      'Alert',
      'Tag',
      'Text',
      'Descriptions',
      'DescriptionsItem',
      'FormItem',
      'Tabs'
    ].flatMap(name => [
      [name, container],
      ['N' + name, container]
    ])
  );
  const page = mount(FieldPolicyDrawer, {
    props: {
      visible: false,
      roleId: '201',
      identity: '0/101',
      canMenu,
      maintenance,
      repository: adapter
    },
    global: {
      stubs: {
        ...stubs,
        Button: button,
        Select: true,
        Input: true,
        DataTable: true,
        TabPane: true,
        Divider: true,
        Empty: true
      }
    }
  });
  await page.setProps({ visible: true });
  await flushPromises();
  return { page, repo };
}
beforeEach(() => vi.clearAllMocks());

it('keeps both cards mounted, locks the old form and honors the latest menu choice', async () => {
  const { page, repo } = await navigationPage(true);
  try {
    const entry = (id: string) => page.get('[data-field-object="' + id + '"]');
    await entry('system.user').trigger('click');
    await flushPromises();
    const tree = page.get('.permission-card:first-child').element;
    const matrix = page.findComponent(UserListPermissions).element;
    const calls = repo.object.mock.calls.length;
    await entry('system.user').trigger('click');
    expect(repo.object).toHaveBeenCalledTimes(calls);
    let finish!: (doc: unknown) => void;
    repo.object.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
    await entry('system.dept').trigger('click');
    await flushPromises();
    expect(page.get('.permission-card:first-child').element).toBe(tree);
    expect(page.findComponent(UserListPermissions).element).toBe(matrix);
    expect(page.findComponent(UserListPermissions).props('disabled')).toBe(true);
    expect(page.get('.field-card').attributes('aria-busy')).toBe('true');
    await entry('system.data_scope_demo').trigger('click');
    await flushPromises();
    expect(page.findComponent(UserListPermissions).props('document').objectId).toBe('system.data_scope_demo');
    finish({ ...context, role: { roleId: '201' }, objectId: 'system.dept', rules: [] });
    await flushPromises();
    expect(page.findComponent(UserListPermissions).props('document').objectId).toBe('system.data_scope_demo');
    expect(page.get('.permission-card:first-child').element).toBe(tree);
    expect(repo.catalog).toHaveBeenCalledTimes(1);
    expect(repo.manifest).toHaveBeenCalledTimes(1);
  } finally {
    page.unmount();
  }
});
const objects = ['system.user', 'system.dept', 'system.data_scope_demo'];
async function navigationPage(canMenu: boolean, maintenance = true) {
  const repo = repository();
  const base = await repo.object();
  if (!maintenance)
    Object.assign(base, {
      saveEffective: true,
      actionGrants: { read: false },
      actionMenuIds: { read: ['11'] },
      menuRequirements: { read: [['11']] }
    });
  repo.object.mockImplementation(async (_role, objectId) =>
    objectId === 'system.dept'
      ? {
          ...base,
          objectId,
          listFields: undefined,
          listAccesses: undefined,
          listPolicy: null,
          ruleFields: { read: ['email'] }
        }
      : { ...base, objectId }
  );
  repo.catalog.mockResolvedValue({
    ...context,
    complete: true,
    objects: objects.map((objectId, i) => ({
      objectId,
      fields: [field],
      menuEntries: [{ menuId: String(i + 1), purpose: 'read' }]
    }))
  });
  menuApi.fetchGetMenuTree.mockResolvedValue({
    data: objects.map((label, i) => ({
      id: String(i + 1),
      pId: '0',
      label,
      children: [{ id: String(i + 11), pId: String(i + 1), label: 'Query' }]
    }))
  });
  menuApi.fetchGetRoleMenuList.mockResolvedValue({ data: [] });
  return render(true, canMenu, repo, repo, maintenance);
}
it.each([true, false])('opens all catalog objects from the left with menu authority %s', async canMenu => {
  const { page } = await navigationPage(canMenu);
  for (const id of objects) {
    await page.get(`.permission-card:first-child [data-field-object="${id}"]`).trigger('click');
    await flushPromises();
    if (id === 'system.dept') {
      expect(page.findComponent(DepartmentContactMatrix).props('object').objectId).toBe(id);
      expect(page.findComponent(UserListPermissions).exists()).toBe(false);
    } else {
      expect(page.findComponent(UserListPermissions).props('document').objectId).toBe(id);
      expect(page.findComponent(UserListPermissions).props('purpose')).toBe('read');
    }
    expect(page.get('.field-title').text()).toContain(id.replaceAll('.', '_'));
  }
  expect(page.find('.object-picker').exists()).toBe(false);
  expect(menuApi.fetchGetRoleMenuList).toHaveBeenCalledTimes(canMenu ? 1 : 0);
  expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
  page.unmount();
});
it('offers one field settings entry per menu and keeps the action checkbox usable', async () => {
  const { page, repo } = await navigationPage(true);
  const tree = page.get('.n-tree');
  const actions = () => tree.findAll('[role="checkbox"][aria-label="Query"]');
  expect(actions()).toHaveLength(0);
  await tree.get('.n-tree-node-switcher').trigger('click');
  expect(actions()).toHaveLength(1);
  await tree.get('.n-tree-node-switcher').trigger('click');
  expect(actions()).toHaveLength(0);
  await tree.get('[data-field-entry="1"]').trigger('click');
  await flushPromises();
  expect(actions()).toHaveLength(1);
  const action = tree.get('[role="checkbox"][aria-label="Query"]');
  expect(tree.findAll('[data-field-entry]').map(entry => entry.attributes('data-field-entry'))).toEqual([
    '1',
    '2',
    '3'
  ]);
  expect(action.element.closest('.n-tree-node')?.querySelector('[data-field-entry]')).toBeNull();
  const initialLoads = repo.object.mock.calls.length;
  await action.trigger('click');
  expect(action.attributes('aria-checked')).toBe('true');
  expect(repo.object).toHaveBeenCalledTimes(initialLoads);
  expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
  page.unmount();
});
it('restores the expanded menu and its draft checkboxes when menu search is cleared', async () => {
  const { page } = await navigationPage(true);
  try {
    await page.get('[data-field-entry="1"]').trigger('click');
    await flushPromises();
    const query = () => page.get('.n-tree [aria-label="Query"]');
    await query().trigger('click');
    const search = page
      .findAllComponents({ name: 'Input' })
      .find(input => input.props('placeholder') === 'fieldPolicy.searchMenus')!;
    search.vm.$emit('update:value', 'system.dept');
    await flushPromises();
    expect(page.find('.n-tree [data-field-entry="1"]').exists()).toBe(false);
    search.vm.$emit('update:value', '');
    await flushPromises();
    expect(query().attributes('aria-checked')).toBe('true');
    expect(page.find('.n-tree [data-field-entry="1"]').exists()).toBe(true);
    expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});
it('keeps field and menu edits when a cross-object switch is cancelled', async () => {
  const { page } = await navigationPage(true);
  await page.get('[data-field-object="system.user"]').trigger('click');
  await page.get('[role="checkbox"]').trigger('click');
  await page.get('[data-batch="off"]').trigger('click');
  await page.get('[data-field-object="system.dept"]').trigger('click');
  dialogs.warning.mock.calls.at(-1)![0].onNegativeClick();
  await flushPromises();
  expect(page.get('.field-title').text()).toContain('system_user');
  expect(page.findComponent(UserListPermissions).props('policy')?.read).toEqual(['nickname']);
  expect(page.text()).toContain('fieldPolicy.saveMenus');
  page.unmount();
});
it.each([false, true])(
  'revalidates menus after an epoch change and preserves a dirty menu draft (%s)',
  async dirtyMenu => {
    const { page, repo } = await navigationPage(true);
    try {
      if (dirtyMenu) await page.get('[role="checkbox"]').trigger('click');
      const newer = { ...context, epoch: '2' };
      const oldPage = await repo.catalog.mock.results[0].value;
      repo.catalog.mockResolvedValue({ ...oldPage, ...newer });
      repo.manifest.mockResolvedValue({ ...newer, items: [], activationBlockers: [] });
      repo.object.mockResolvedValue({ ...newer, role: { roleId: '201' }, objectId: 'system.dept', rules: [] });
      await page.get('[data-field-object="system.dept"]').trigger('click');
      await flushPromises();
      expect(menuApi.fetchGetRoleMenuList).toHaveBeenCalledTimes(dirtyMenu ? 1 : 2);
      if (dirtyMenu) {
        const saveMenus = page.findAll('button').find(b => b.text() === 'fieldPolicy.saveMenus')!;
        expect(saveMenus.element.disabled).toBe(true);
        expect(page.text()).toContain('fieldPolicy.menuChangeNeedsReload');
        expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
      }
      expect(page.get('.field-title').text()).toContain('system_dept');
    } finally {
      page.unmount();
    }
  }
);
it('keeps tenant staging out of ordinary roles until direct saving is enabled', async () => {
  const repo = repository();
  const { page } = await render(true, false, repo, repo, false);
  try {
    expect(repo.manifest).not.toHaveBeenCalled();
    expect(page.text()).toContain('fieldPolicy.directSavePending');
    expect(page.text()).not.toContain('fieldPolicy.saveCandidate');
    expect(page.find('.field-actions').exists()).toBe(false);
    expect(page.getComponent(UserListPermissions).props('disabled')).toBe(true);
  } finally {
    page.unmount();
  }
});

async function daily() {
  const repo = repository();
  repo.object.mockResolvedValue({ ...(await repo.object()), saveEffective: true, tenantManagement: true });
  repo.preview.mockResolvedValue({
    diff: [],
    changeCount: 1,
    previewDigest: 'current',
    expiresAt: new Date(Date.now() + 60000).toISOString()
  });
  const { page } = await render(true, false, repo, repo, false);
  const save = () => page.get('.permission-page [data-save-fields]');
  const change = () => page.get('td[data-field="nickname"][data-purpose="read"] input').setValue(false);
  return { page, repo, save, change };
}

it('allows inspecting and cancelling local changes without publishing or loading tenant state', async () => {
  const { page, repo, save, change } = await daily();
  try {
    expect(repo.manifest).not.toHaveBeenCalled();
    expect(page.get('.permission-page').classes()).toContain('daily');
    expect(save().attributes('disabled')).toBeDefined();
    await change();
    await page.get('[data-review-fields]').trigger('click');
    await flushPromises();
    expect(page.findComponent(FieldPolicyPreview).exists()).toBe(true);
    expect(page.find('textarea').exists()).toBe(false);
    await page.get('[data-cancel-fields]').trigger('click');
    expect(page.findComponent(FieldPolicyPreview).exists()).toBe(false);
    expect(save().attributes('disabled')).toBeDefined();
    expect(repo.publish).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});

it('keeps the editor mounted while refreshing a saved policy and reuses a valid preview', async () => {
  const { page, repo, save, change } = await daily();
  try {
    const editor = page.get('.field-editor').element;
    await change();
    await page.get('[data-review-fields]').trigger('click');
    await flushPromises();
    let resolve!: (value: unknown) => void;
    repo.object.mockReturnValueOnce(
      new Promise(done => {
        resolve = done;
      })
    );
    await save().trigger('click');
    await flushPromises();
    expect(repo.preview).toHaveBeenCalledOnce();
    expect(repo.publish).toHaveBeenCalledOnce();
    expect(page.find('.field-editor').exists()).toBe(true);
    expect(page.get('.field-editor').element).toBe(editor);
    expect(save().attributes('disabled')).toBeDefined();
    resolve(await repo.object());
    await flushPromises();
    expect(page.get('.field-editor').element).toBe(editor);
    expect(save().attributes('disabled')).toBeDefined();
  } finally {
    page.unmount();
  }
});

it('keeps maintenance controls on the field side and identifies environment blockers first', async () => {
  const repo = repository();
  repo.manifest.mockResolvedValue({
    ...(await repo.manifest()),
    activationBlockers: ['QUALIFICATION_REQUIRED', 'ACTIVATION_AUTHORITY_REQUIRED']
  });
  const { page } = await render(true, false, repo);
  try {
    const fieldSide = page.get('.field-card').text();
    expect(fieldSide).toContain('fieldPolicy.qualificationRequired');
    expect(fieldSide).not.toContain('fieldPolicy.activationPermission');
    expect(page.get('.menu-card').text()).not.toContain('fieldPolicy.tenantManifest');
  } finally {
    page.unmount();
  }
});

it.each(['expired', 'identity', 'duplicate'])('guards a direct save against %s', async scenario => {
  const { page, repo, save, change } = await daily();
  try {
    let resolve!: (result: unknown) => void;
    repo.preview.mockReturnValueOnce(
      new Promise(done => {
        resolve = done;
      })
    );
    await change();
    await save().trigger('click');
    await save().trigger('click');
    expect(repo.preview).toHaveBeenCalledOnce();
    if (scenario === 'identity') await page.setProps({ identity: '0/202' });
    resolve({
      previewDigest: 'current',
      expiresAt: new Date(Date.now() + (scenario === 'expired' ? -1000 : 60000)).toISOString()
    });
    await flushPromises();
    expect(repo.publish).toHaveBeenCalledTimes(scenario === 'duplicate' ? 1 : 0);
  } finally {
    page.unmount();
  }
});

it('shows the next publish step and keeps the reason after saving a role draft', async () => {
  const { page, repo } = await render();
  const find = (key: string) => page.findAll('button').find(b => b.text() === 'fieldPolicy.' + key);
  repo.preview.mockResolvedValue({
    diff: [],
    changeCount: 0,
    previewDigest: 'reviewed',
    expiresAt: new Date(Date.now() + 300000).toISOString()
  });
  repo.publish.mockResolvedValue({ headVersion: '2' });
  await find('preview')!.trigger('click');
  await flushPromises();
  expect(page.get('.field-card').findComponent(FieldPolicyPreview).exists()).toBe(true);
  const input = () => page.findAllComponents({ name: 'Input' }).find(i => i.props('type') === 'textarea')!;
  input().vm.$emit('update:value', 'department review');
  await flushPromises();
  await find('saveCandidate')!.trigger('click');
  await flushPromises();
  expect(repo.publish).toHaveBeenCalledOnce();
  expect(input().props('value')).toBe('department review');
  expect(find('previewManifest')).toBeDefined();
  expect(find('activate')).toBeUndefined();
  expect(repo.activate).not.toHaveBeenCalled();
  await page.setProps({ identity: 'other session' });
  await flushPromises();
  expect(input().props('value')).toBe('');
  page.unmount();
});

it('keeps personal and unmatched accesses out of the role editor even with a wider catalog', async () => {
  const repo = repository();
  const personal = { ...field.choices[0], access: { operation: 'read', purpose: 'own-account', use: '' } };
  const oldRule = { fieldId: field.fieldId, access: personal.access, effect: 'deny', level: 'plain', maskId: null };
  repo.catalog.mockResolvedValue({
    ...context,
    complete: true,
    nextCursor: null,
    objects: [{ objectId: 'system.user', fields: [{ ...field, choices: [...field.choices, personal] }] }]
  });
  repo.object.mockResolvedValue({
    ...context,
    objectId: 'system.user',
    role: { roleId: '201' },
    bindingVersion: '1',
    rules: [oldRule],
    listFields: { read: ['nickname'], query: [] },
    listPolicy: { mode: 'restrict_selected', read: [], query: [] },
    listAccesses: [{ fieldId: field.fieldId, access: field.choices[0].access }],
    actionGrants: { read: true }
  });
  const { page } = await render(true, false, repo);
  try {
    expect(page.text()).not.toContain('fieldPolicy.otherUses');
    expect(page.findAll('.matrix-viewport')).toHaveLength(1);
    await page.get('[data-batch="off"]').trigger('click');
    await page.get('.field-actions button').trigger('click');
    expect(repo.preview.mock.calls[0][2]).toMatchObject({ rules: [oldRule], listPolicy: { read: ['nickname'] } });
  } finally {
    page.unmount();
  }
});

it('saves a user matrix change in one click through the normal role-scoped management API', async () => {
  const target = '/system/field-policy/roles/201/objects/system.user';
  const base = { ...context, saveEffective: true, tenantManagement: false };
  const catalog = { ...base, complete: true, objects: [{ objectId: 'system.user', fields: [field] }] };
  const policy = { mode: 'restrict_selected' as const, read: [], query: [] };
  const doc = {
    ...base,
    objectId: 'system.user',
    role: { roleId: '201', roleCode: 'SALES' },
    bindingVersion: '7',
    rules: [],
    listPolicy: policy,
    listFields: { read: ['nickname'], query: [] },
    actionGrants: { read: true },
    listAccesses: [{ fieldId: 'nickname', access: field.choices[0].access }]
  };
  request.mockImplementation(async ({ url }) => {
    if (url === '/system/field-policy/catalog?cursor=0') return { data: catalog };
    if (url === target) return { data: doc };
    if (url === target + '/preview')
      return {
        data: {
          diff: [],
          changeCount: 1,
          previewDigest: 'signed-matrix-preview',
          expiresAt: new Date(Date.now() + 300000).toISOString()
        }
      };
    if (url === target + '/revisions') return { data: { headVersion: '2', epoch: '2' } };
    throw Error(`Unexpected role management request ${url}`);
  });
  const { page } = await render(true, false, undefined, fieldPolicyRepository, false);
  try {
    const save = page.get<HTMLButtonElement>('.permission-page [data-save-fields]');
    expect(save.element.disabled).toBe(true);
    await page.get('td[data-field="nickname"][data-purpose="read"] input').setValue(false);
    expect(save.element.disabled).toBe(false);
    await save.trigger('click');
    await flushPromises();
    const draft = {
      catalogDigest: 'catalog',
      expectedVersion: '1',
      expectedBindingVersion: '7',
      rules: [],
      listPolicy: { ...policy, read: ['nickname'] }
    };
    const posts = request.mock.calls.map(([call]) => call).filter(call => call.method === 'post');
    expect(posts).toEqual([
      { url: target + '/preview', method: 'post', data: draft, signal: expect.any(AbortSignal) },
      {
        url: target + '/revisions',
        method: 'post',
        data: {
          ...draft,
          previewDigest: 'signed-matrix-preview',
          reason: expect.stringContaining('system.user'),
          requestId: expect.stringMatching(/^[\da-f-]{36}$/i)
        },
        signal: undefined
      }
    ]);
    expect(dialogs.success).toHaveBeenCalledWith('fieldPolicy.roleChangeEffective');
  } finally {
    page.unmount();
  }
});
it('opens the tenant defaults impact from role management without writing a candidate', async () => {
  const { page, repo } = await render();
  repo.manifest.mockResolvedValue({
    ...context,
    functionFieldDefaults: false,
    items: [],
    activationBlockers: []
  });
  repo.previewDefaults.mockResolvedValue({
    ...context,
    stamp: 'snapshot',
    nextCursor: '201',
    records: [
      {
        roleId: '201',
        roleName: 'Sales',
        changes: [
          {
            objectId: 'system.dept',
            fieldId: 'phone',
            access: { operation: 'read', purpose: 'management.read', use: '' },
            action: null,
            before: 'hidden',
            after: 'masked'
          }
        ],
        activeAllowlists: [],
        pending: []
      }
    ]
  });
  await page.setProps({ visible: false });
  await page.setProps({ visible: true });
  await flushPromises();
  const open = page.findAll('button').find(b => b.text().includes('fieldPolicy.previewDefaults'));
  expect(open).toBeDefined();
  await open!.trigger('click');
  await flushPromises();
  expect(page.text()).toContain('Sales');
  expect(page.text()).toContain('masked');
  repo.previewDefaults.mockRejectedValueOnce(new Error('FIELD_POLICY_VERSION_CONFLICT'));
  await page
    .findAll('button')
    .find(b => b.text().includes('fieldPolicy.nextRoles'))!
    .trigger('click');
  await flushPromises();
  expect(repo.previewDefaults.mock.calls.at(-1)?.slice(0, 2)).toEqual(['201', 'snapshot']);
  expect(page.text()).not.toContain('Sales');
  expect(page.text()).toContain('fieldPolicy.defaultsFailed');
  expect(repo.publish).not.toHaveBeenCalled();
  expect(repo.activate).not.toHaveBeenCalled();
});
it.each([false, true])('requires current-context confirmation before ready (identity changed: %s)', async changed => {
  const { page, repo } = await render();
  repo.manifest.mockResolvedValue({
    ...context,
    candidateManifestId: '123',
    candidateManifestDigest: 'candidate',
    readyUntil: null,
    canReady: true,
    canActivate: false,
    activationBlockers: [],
    items: []
  });
  await page
    .findAll('button')
    .find(b => b.text() === 'fieldPolicy.reload')!
    .trigger('click');
  await flushPromises();
  page
    .findAllComponents({ name: 'Input' })
    .find(input => input.props('type') === 'textarea')!
    .vm.$emit('update:value', 'review complete tenant');
  await flushPromises();
  const action = page.findAll('button').find(b => b.text() === 'fieldPolicy.ready')!;
  expect(action.attributes('disabled')).toBeUndefined();
  await action.trigger('click');
  const confirmation = dialogs.warning.mock.calls[0][0];
  expect(repo.ready).not.toHaveBeenCalled();
  if (changed) {
    await page.setProps({ identity: '0/102' });
    await flushPromises();
  }
  await confirmation.onPositiveClick();
  expect(repo.ready).toHaveBeenCalledTimes(changed ? 0 : 1);
  expect(repo.activate).not.toHaveBeenCalled();
  page.unmount();
});
it('retains confirmed action order and requires confirmation before discarding a draft', async () => {
  const { page, repo } = await render();
  const actions = page.findAll('[data-batch]');
  expect(actions.map(item => item.attributes('data-batch'))).toEqual(['on', 'off']);
  await actions[1].trigger('click');
  const pending = page.vm.confirmLeave();
  expect(dialogs.warning).toHaveBeenCalledTimes(1);
  dialogs.warning.mock.calls[0][0].onNegativeClick();
  expect(await pending).toBe(false);
  const accepted = page.vm.confirmLeave();
  dialogs.warning.mock.calls[1][0].onPositiveClick();
  expect(await accepted).toBe(true);
  expect(repo.publish).not.toHaveBeenCalled();
  page.unmount();
});
it('keeps read-only management controls disabled and clears on identity handoff', async () => {
  const { page } = await render(false);
  const actions = page.findAll('button');
  expect(page.get('[data-batch="off"]').attributes('disabled')).toBeDefined();
  expect(actions.find(b => b.text() === 'fieldPolicy.saveCandidate')!.attributes('disabled')).toBeDefined();
  expect(page.findComponent(UserListPermissions).props('disabled')).toBe(true);
  await page.setProps({ identity: '' });
  await flushPromises();
  expect(page.findComponent(UserListPermissions).exists()).toBe(false);
  page.unmount();
});
it('invalidates a pending leave confirmation when identity changes', async () => {
  const { page } = await render();
  await page.get('[data-batch="off"]').trigger('click');
  const pending = page.vm.confirmLeave();
  const confirmation = dialogs.warning.mock.calls[0][0];
  await page.setProps({ identity: '0/102' });
  await flushPromises();
  confirmation.onPositiveClick();
  expect(await pending).toBe(false);
  page.unmount();
});
it.each(['system.user', 'system.dept'])(
  'does not fall back to a generic editor without a declaration for %s',
  async objectId => {
    const repo = repository();
    repo.catalog.mockResolvedValue({
      ...context,
      objects: [{ objectId, fields: [field] }],
      complete: true,
      nextCursor: null
    });
    repo.object.mockResolvedValue({ ...context, objectId, role: { roleId: '201' }, bindingVersion: '0', rules: [] });
    const { page } = await render(true, false, repo);
    try {
      expect(page.find('.field-card').exists()).toBe(true);
      expect(page.find('.matrix-viewport').exists()).toBe(false);
      expect(page.find('[data-batch]').exists()).toBe(false);
      expect(page.find('.field-actions').exists()).toBe(false);
      expect(page.find('.field-card').text()).not.toContain('fieldPolicy.recommend');
      expect(repo.preview).not.toHaveBeenCalled();
    } finally {
      page.unmount();
    }
  }
);

it.each([false, true])('confirms only a complete defaults preview in the same open role (%s)', async changed => {
  const { page, repo } = await render();
  const state = {
    ...context,
    functionFieldDefaults: false,
    departmentContactDefaults: false,
    capabilities: { ...context.capabilities, activate: true },
    items: [],
    activationBlockers: []
  };
  repo.manifest.mockResolvedValue(state);
  repo.previewDefaults
    .mockResolvedValueOnce({ ...state, stamp: 'one', review: 'continue', nextCursor: '201', records: [] })
    .mockResolvedValueOnce({ ...state, stamp: 'one', review: 'finished', nextCursor: null, records: [] });
  const action = (key: string) => page.findAll('button').find(b => b.text() === 'fieldPolicy.' + key);
  await action('reload')!.trigger('click');
  await flushPromises();
  page
    .findAllComponents({ name: 'Input' })
    .find(input => input.props('type') === 'textarea')!
    .vm.$emit('update:value', 'reviewed defaults');
  await action('previewDefaults')!.trigger('click');
  await flushPromises();
  expect(action('confirmDefaults')).toBeUndefined();
  await action('nextRoles')!.trigger('click');
  await flushPromises();
  await action('confirmDefaults')!.trigger('click');
  expect(repo.confirmDefaults).not.toHaveBeenCalled();
  const confirm = dialogs.warning.mock.calls.at(-1)![0];
  if (changed) await page.setProps({ visible: false });
  await confirm.onPositiveClick();
  if (changed) expect(repo.confirmDefaults).not.toHaveBeenCalled();
  else
    expect(repo.confirmDefaults).toHaveBeenCalledWith({
      expectedVersion: '1',
      expectedEpoch: '1',
      stamp: 'one',
      review: 'finished',
      confirmed: true,
      reason: 'reviewed defaults',
      requestId: expect.any(String)
    });
});

it('distinguishes unsaved menu choices from confirmed field functions, including a failed save', async () => {
  const repo = repository();
  const query = '902';
  const role = { roleId: '201', roleCode: 'STAFF', roleName: 'Operator', dataScope: '1' };
  let saved = false;
  const doc = () => ({
    ...context,
    role,
    objectId: 'system.user',
    bindingVersion: '1',
    rules: [],
    listPolicy: { mode: 'restrict_selected', read: [], query: [] },
    listFields: { read: ['nickname'], query: ['nickname'] },
    listAccesses: [
      { fieldId: 'nickname', access: field.choices[0].access },
      { fieldId: 'nickname', access: { operation: 'like', purpose: 'management.query', use: 'filter' } }
    ],
    actionMenuIds: { read: [query], query: [query] },
    actionGrants: { read: saved, query: saved }
  });
  repo.catalog.mockResolvedValue({
    ...context,
    objects: [{ objectId: 'system.user', fields: [field], menuEntries: [{ menuId: '901', purpose: 'read' }] }],
    complete: true,
    nextCursor: null
  });
  repo.object.mockImplementation(async () => doc());
  menuApi.fetchGetMenuTree.mockResolvedValue({
    data: [{ id: '901', label: 'Users', children: [{ id: query, label: 'List' }] }]
  });
  menuApi.fetchGetRoleMenuList.mockImplementation(async () => ({ data: saved ? ['901', query] : [] }));
  menuApi.fetchUpdateRoleMenu.mockResolvedValueOnce({ error: Error('save') }).mockImplementation(async () => {
    saved = true;
    return { error: null };
  });
  const { page } = await render(true, true, repo);
  try {
    await page.get('[data-field-object="system.user"]').trigger('click');
    const toggle = () => page.get('[role="checkbox"][aria-label="List"]').trigger('click');
    const save = () =>
      page
        .findAll('button')
        .find(b => b.text() === 'fieldPolicy.saveMenus')!
        .trigger('click');
    const cell = () => page.get('td[data-field="nickname"][data-purpose="query"]');
    expect(cell().text()).toBe('fieldPolicy.matrixNoFunction');
    await toggle();
    expect(page.get('th:has([data-column="query"]) [data-menu-status]').text()).toBe('fieldPolicy.menuGrantPending');
    expect(cell().text()).not.toContain('fieldPolicy.menuGrantPending');
    expect(cell().find('input,select').exists()).toBe(false);
    await toggle();
    expect(cell().text()).toBe('fieldPolicy.matrixNoFunction');
    await toggle();
    await save();
    await flushPromises();
    expect(page.get('th:has([data-column="query"]) [data-menu-status]').text()).toBe('fieldPolicy.menuGrantPending');
    await save();
    await flushPromises();
    expect(cell().get('input').element.disabled).toBe(false);
    await toggle();
    expect(page.get('th[data-focused="false"] small[data-menu-status]').text()).toBe('fieldPolicy.menuRemovalPending');
    await toggle();
    expect(page.find('[data-menu-status]').exists()).toBe(false);
    expect(repo.publish).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});

it('explains additional field requirements when the main menu has already been granted', async () => {
  const repo = repository();
  repo.catalog.mockResolvedValue({
    ...context,
    objects: [{ objectId: 'system.user', fields: [field] }],
    complete: true
  });
  repo.object.mockResolvedValue({
    ...context,
    role: { roleId: '201', roleCode: 'STAFF' },
    objectId: 'system.user',
    rules: [],
    listPolicy: { mode: 'restrict_selected', read: [], query: [], importRelations: [] },
    listFields: { read: ['nickname'], query: [], importRelations: ['roles'] },
    listAccesses: [
      { fieldId: 'nickname', access: field.choices[0].access },
      { fieldId: 'roles', access: { operation: 'replace', purpose: 'import', use: '' } }
    ],
    actionMenuIds: { importRelations: ['930'] },
    actionGrants: { read: true, importRelations: true },
    unavailableFields: { importRelations: ['roles'] }
  });
  const { page } = await render(true, false, repo);
  try {
    const cell = page.get('td[data-field="roles"][data-purpose="import"]');
    expect(cell.text()).toBe('fieldPolicy.menuNeedsRoleAssignment');
    expect(cell.find('input,select').exists()).toBe(false);
    expect(menuApi.fetchGetMenuTree).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});

it.each(['save', 'cancel'])('edits across objects with one role-wide %s', async operation => {
  const { page, repo } = await navigationPage(true, false);
  const open = async (id: string) => {
    await page.get('[data-field-object="' + id + '"]').trigger('click');
    await flushPromises();
  };
  const read = () => page.get<HTMLInputElement>('td[data-field="nickname"][data-purpose="read"] input');
  try {
    await open('system.user');
    const action = page.get('[role="checkbox"][aria-label="Query"]');
    expect(page.find('td[data-purpose="read"] input').exists()).toBe(false);
    await action.trigger('click');
    expect(read().element.disabled).toBe(false);
    await read().setValue(false);
    await open('system.data_scope_demo');
    expect(dialogs.warning).not.toHaveBeenCalled();
    await read().setValue(false);
    await open('system.user');
    expect(read().element.checked).toBe(false);
    expect(page.find('.permission-card [data-save-fields]').exists()).toBe(false);
    expect(page.text()).not.toContain('fieldPolicy.saveMenus');
    repo.preview.mockResolvedValue({
      diff: [],
      changeCount: 1,
      previewDigest: 'signed',
      expiresAt: new Date(Date.now() + 60000).toISOString()
    });
    repo.savePermissions.mockResolvedValue({ headVersion: '2', epoch: '2' });
    await page.get('[data-review-fields]').trigger('click');
    await flushPromises();
    expect(page.findAllComponents(FieldPolicyPreview)).toHaveLength(2);
    expect(repo.savePermissions).not.toHaveBeenCalled();
    await page.get(operation === 'save' ? '[data-save-fields]' : '[data-cancel-fields]').trigger('click');
    await flushPromises();
    expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
    expect(repo.publish).not.toHaveBeenCalled();
    expect(repo.savePermissions).toHaveBeenCalledTimes(operation === 'save' ? 1 : 0);
    if (operation === 'save') {
      const [role, body] = repo.savePermissions.mock.calls[0];
      expect(role).toBe('201');
      expect(body.menu.before).toEqual([]);
      expect(body.menu.after.sort()).toEqual(['1', '11']);
      expect(body.changes.map((c: { objectId: string }) => c.objectId).sort()).toEqual([
        'system.data_scope_demo',
        'system.user'
      ]);
      expect(body.expectedEpoch).toBe('1');
    } else {
      expect(action.attributes('aria-checked')).toBe('false');
    }
    expect(page.get('[data-save-fields]').attributes('disabled')).toBeDefined();
  } finally {
    page.unmount();
  }
});

it('reviews menu-only changes in the common panel and never asks for field editing', async () => {
  const { page, repo } = await navigationPage(true, false);
  try {
    const choose = () => page.get('[role="checkbox"][aria-label="Query"]').trigger('click');
    await page.get('.n-tree-node-switcher').trigger('click');
    await choose();
    await page.get('[data-review-fields]').trigger('click');
    await flushPromises();
    expect(page.get('.field-title h2').text()).toBe('fieldPolicy.viewChanges');
    expect(page.get('.field-comparison').text()).toContain('Query');
    await page.get('[data-cancel-fields]').trigger('click');
    expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
    await choose();
    menuApi.fetchUpdateRoleMenu.mockResolvedValueOnce({ error: null });
    await page.get('[data-save-fields]').trigger('click');
    await flushPromises();
    expect(menuApi.fetchUpdateRoleMenu).toHaveBeenCalledOnce();
    expect(repo.preview).not.toHaveBeenCalled();
    expect(repo.publish).not.toHaveBeenCalled();
    expect(repo.savePermissions).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});

it('locks a combined edit if the role version changes during navigation', async () => {
  const { page, repo } = await navigationPage(true, false);
  try {
    await page.get('[data-field-object="system.user"]').trigger('click');
    await flushPromises();
    await page.get('[role="checkbox"][aria-label="Query"]').trigger('click');
    await page.get('td[data-field="nickname"][data-purpose="read"] input').setValue(false);
    const latest = await repo.object('201', 'system.data_scope_demo');
    repo.object.mockResolvedValueOnce({ ...latest, epoch: '2' });
    await page.get('[data-field-object="system.data_scope_demo"]').trigger('click');
    await flushPromises();
    expect(page.get('.change-summary').text()).toContain('fieldPolicy.fieldChangeCount');
    expect(page.get('[data-save-fields]').attributes('disabled')).toBeDefined();
    expect(repo.savePermissions).not.toHaveBeenCalled();
    expect(menuApi.fetchUpdateRoleMenu).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});
