import { defineComponent } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import FieldPolicyDrawer from '../field-policy-drawer.vue';
import FieldPolicyRules from '../field-policy-rules.vue';

const dialogs = vi.hoisted(() => ({ warning: vi.fn(), success: vi.fn() }));
vi.mock('naive-ui', async importOriginal => ({
  ...(await importOriginal<typeof import('naive-ui')>()),
  useDialog: () => dialogs,
  useMessage: () => dialogs
}));
vi.mock('@/locales', () => ({ $t: (key: string) => key }));
const container = defineComponent({
  template: '<div><slot /><slot name="recommend" /><slot name="preview" /></div>'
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
async function render(edit = true) {
  const repo = repository(edit);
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
      repository: repo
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
  const actions = page.findAll('button').map(b => b.text());
  const index = actions.indexOf('fieldPolicy.recommend');
  expect(actions.slice(index, index + 3)).toEqual([
    'fieldPolicy.recommend',
    'fieldPolicy.bulkAllow',
    'fieldPolicy.bulkDeny'
  ]);
  await page.findAll('button')[index].trigger('click');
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
  expect(actions.find(b => b.text() === 'fieldPolicy.recommend')!.attributes('disabled')).toBeDefined();
  expect(actions.find(b => b.text() === 'fieldPolicy.saveCandidate')!.attributes('disabled')).toBeDefined();
  expect(page.findComponent(FieldPolicyRules).props('disabled')).toBe(true);
  await page.setProps({ identity: '' });
  await flushPromises();
  expect(page.findComponent(FieldPolicyRules).exists()).toBe(false);
  page.unmount();
});
it('invalidates a pending leave confirmation when identity changes', async () => {
  const { page } = await render();
  await page
    .findAll('button')
    .find(b => b.text() === 'fieldPolicy.recommend')!
    .trigger('click');
  const pending = page.vm.confirmLeave();
  const confirmation = dialogs.warning.mock.calls[0][0];
  await page.setProps({ identity: '0/102' });
  await flushPromises();
  confirmation.onPositiveClick();
  expect(await pending).toBe(false);
  page.unmount();
});
it('does not apply a bulk confirmation to replaced metadata with the same object ID', async () => {
  const object = {
    objectId: 'system.user',
    fields: [field]
  } as Api.FieldManagement.Object;
  const page = mount(FieldPolicyRules, {
    props: { object, rules: [], disabled: false, complete: true },
    global: {
      stubs: {
        Button: button,
        Tabs: container,
        TabPane: true,
        Text: container,
        Space: container,
        Input: true,
        DataTable: true
      }
    }
  });
  await page
    .findAll('button')
    .find(b => b.text() === 'fieldPolicy.bulkAllow')!
    .trigger('click');
  const confirmation = dialogs.warning.mock.calls[0][0];
  await page.setProps({
    object: { ...object, fields: [{ ...field, structural: true }] }
  });
  confirmation.onPositiveClick();
  expect(page.emitted('change')).toBeUndefined();
  page.unmount();
});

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
