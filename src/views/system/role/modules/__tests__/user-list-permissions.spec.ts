import { flushPromises, mount } from '@vue/test-utils';
import { NPagination } from 'naive-ui';
import { describe, expect, it, vi } from 'vitest';
import UserListPermissions from '../user-list-permissions.vue';

vi.mock('@/locales', () => ({ $t: (key: string) => key }));

type Policy = Api.FieldManagement.ListPolicy;
type Doc = Api.FieldManagement.Document;
const policy: Policy = { mode: 'restrict_selected', read: [], query: [] };
const doc = {
  role: { roleId: '201' },
  listActionGranted: true,
  listFields: { read: ['title', 'content', 'status'], query: ['title', 'status'] },
  copyFields: { read: ['title'], query: ['status'] }
} as Doc;

function setup(document: Doc = doc, initial: Policy = policy) {
  const page = mount(UserListPermissions, {
    props: { document, policy: initial, disabled: false },
    global: { stubs: { teleport: true } }
  });
  const button = (key: string) => page.findAll('button').find(b => b.text() === key)!;
  const cell = (field: string, column: string) =>
    page.get('[data-field="' + field + '"][data-purpose="' + column + '"]');
  const last = () => (page.emitted('change')?.at(-1) ?? [])[0] as Policy;
  async function openColumn(column: string) {
    await page.get('[data-open-adopt]').trigger('click');
    await page.get('[role="dialog"] [data-adopt="' + column + '"]').trigger('click');
  }
  return { page, button, cell, last, openColumn };
}

describe('role field permissions matrix', () => {
  it('shows one column action, confirms in a dialog even without overrides and cancels on permission changes', async () => {
    const fields = { ...doc.listFields!, create: ['title'], update: ['status'] };
    const { page, button, last, openColumn } = setup({ ...doc, listFields: fields });
    try {
      expect(page.findAll('[data-open-adopt]')).toHaveLength(1);
      expect(page.findAll('[data-adopt]')).toHaveLength(0);
      await openColumn('create');
      expect(page.get('[role="dialog"]').text()).toContain('fieldPolicy.matrixAdopt');
      expect(page.get('[data-adopt="create"]').attributes('aria-pressed')).toBe('true');
      expect(page.find('.n-alert').exists()).toBe(false);
      await button('common.cancel').trigger('click');
      expect(page.emitted('change')).toBeUndefined();
      await openColumn('update');
      await page.setProps({ disabled: true });
      expect(page.find('[role="dialog"]').exists()).toBe(false);
      expect(page.emitted('change')).toBeUndefined();
      await page.setProps({ disabled: false });
      await openColumn('update');
      await page.get('[data-confirm-adopt]').trigger('click');
      expect(last()).toEqual({ ...policy, update: [] });
      expect(page.find('[role="dialog"]').exists()).toBe(false);
      expect(page.emitted('change')).toHaveLength(1);
    } finally {
      page.unmount();
    }
  });

  it('keeps existing rules until the operator chooses and confirms a mode', async () => {
    const { page, button, last } = setup();
    try {
      await page.setProps({ policy: null });
      expect(page.find('table').exists()).toBe(false);
      expect(page.text()).not.toContain('fieldPolicy.existingRulesHint');
      expect(page.emitted('change')).toBeUndefined();
      await button('fieldPolicy.restrict_selected').trigger('click');
      expect(page.find('[role="dialog"]').exists()).toBe(true);
      await button('common.cancel').trigger('click');
      expect(page.emitted('change')).toBeUndefined();
      await button('fieldPolicy.allow_selected').trigger('click');
      await button('fieldPolicy.startBlank').trigger('click');
      expect(last()).toEqual({ mode: 'allow_selected', read: [], query: [] });
      await page.setProps({ policy: last() });
      expect(page.find('table').exists()).toBe(true);
    } finally {
      page.unmount();
    }
  });

  it('uses the catalog label and shows a fixed dash where a listed field has no query capability', async () => {
    const { page, cell, last } = setup();
    try {
      await page.setProps({
        fields: [{ fieldId: 'content', labelKey: 'page.system.dataScopeDemo.content' } as Api.FieldManagement.Field]
      });
      expect(page.get('tbody').text()).toContain('page.system.dataScopeDemo.content');
      expect(cell('content', 'query').text()).toBe('—');
      expect(cell('content', 'query').find('input,button,select').exists()).toBe(false);
      await page.get('[data-column="query"]').setValue(false);
      expect(last().query).toEqual(['status', 'title']);
      expect(last().read).toEqual([]);
      await page.setProps({ disabled: true });
      expect(page.get('[data-row="content"]').attributes('disabled')).toBeDefined();
    } finally {
      page.unmount();
    }
  });

  it('copies all 1024 fields; batches across pages, singles out one field and honors the search scope', async () => {
    const fields = Array.from({ length: 1024 }, (_, i) => 'field_' + String(i + 1).padStart(4, '0'));
    const selections = { read: fields, query: [], export: fields };
    const { page, button, cell, last } = setup({ ...doc, listFields: selections, copyFields: selections });
    try {
      await page.setProps({ policy: null });
      await button('fieldPolicy.allow_selected').trigger('click');
      await button('common.cancel').trigger('click');
      expect(page.emitted('change')).toBeUndefined();
      await button('fieldPolicy.allow_selected').trigger('click');
      await button('fieldPolicy.copyEffective').trigger('click');
      expect(last()).toEqual({ mode: 'allow_selected', ...selections });
      await page.setProps({ policy: last() });
      const pager = page.getComponent(NPagination);
      expect(pager.props('pageCount')).toBe(21);
      pager.vm.$emit('update:page', 21);
      await flushPromises();
      expect(page.findAll('tbody tr')).toHaveLength(24);
      await cell('field_1024', 'read').get('input').setValue(false);
      expect(last()).toEqual({ mode: 'allow_selected', ...selections, read: fields.slice(0, -1) });
      await page.get('[data-batch="off"]').trigger('click');
      expect(last()).toEqual({ mode: 'allow_selected', read: [], query: [], export: [] });
      await page.get('input[aria-label="fieldPolicy.searchFields"]').setValue('field_102');
      await page.get('[data-column="export"]').setValue(false);
      expect(last().export).toEqual(fields.slice(0, 1019));
      expect(last().read).toEqual(fields);
    } finally {
      page.unmount();
    }
  });

  it('preserves unadopted uses on bulk selection and explicitly adopts a transfer column or starts from blank', async () => {
    const fields = {
      ...doc.listFields!,
      importCreate: ['title'],
      importUpdate: ['title'],
      importMatch: ['status'],
      export: ['title']
    };
    const { page, cell, last, button, openColumn } = setup({ ...doc, listFields: fields });
    try {
      expect(page.findAll('thead [data-column]')).toHaveLength(4);
      expect(cell('title', 'import').text()).toContain('fieldPolicy.purposeNotConfigured');
      expect(page.text()).not.toContain('fieldPolicy.adoptPurposeHint');
      await page.get('[data-batch="off"]').trigger('click');
      expect(last().importCreate).toBeUndefined();
      expect(last().export).toBeUndefined();
      await openColumn('import');
      await page.get('[data-confirm-adopt]').trigger('click');
      expect(last()).toEqual({ ...policy, importCreate: [], importUpdate: [], importMatch: [] });
      await button('fieldPolicy.allow_selected').trigger('click');
      await button('fieldPolicy.startBlank').trigger('click');
      expect(last()).toEqual({ mode: 'allow_selected', read: [], query: [] });
    } finally {
      page.unmount();
    }
  });

  it.each([true, false])(
    'shows the actual legacy fields and saving protocol before replacing a purpose (%s)',
    async saveEffective => {
      const access = { operation: 'export', purpose: 'export', use: '' };
      const entry = { fieldId: 'title', access };
      const rule = { ...entry, effect: 'deny', level: 'plain', maskId: null } as Api.FieldManagement.Rule;
      const unrelated = { ...rule, fieldId: 'status', access: { ...access, use: 'other' } };
      const document = {
        ...doc,
        saveEffective,
        rules: [rule, unrelated],
        listFields: { ...doc.listFields!, export: ['title', 'status'], create: ['status'] },
        listAccesses: [entry, { fieldId: 'status', access }]
      };
      const { page, cell, last, button, openColumn } = setup(document);
      try {
        expect(cell('title', 'export').text()).toContain('fieldPolicy.deny');
        expect(cell('status', 'export').text()).toContain('fieldPolicy.purposeNotConfigured');
        await openColumn('export');
        expect(page.emitted('change')).toBeUndefined();
        const impact = page.get('[data-rule-impact]');
        expect(impact.text()).toContain('title');
        expect(impact.text()).not.toContain('status');
        expect(page.get('[role="dialog"]').text()).toContain(
          saveEffective ? 'fieldPolicy.ruleImpactDirect' : 'fieldPolicy.ruleImpactTenant'
        );
        await button('common.cancel').trigger('click');
        expect(page.find('[data-rule-impact]').exists()).toBe(false);
        expect(page.emitted('change')).toBeUndefined();
        await openColumn('export');
        await page.get('[data-confirm-adopt]').trigger('click');
        expect(last()).toEqual({ ...policy, export: [] });
        await page.setProps({ policy: null });
        await button('fieldPolicy.allow_selected').trigger('click');
        expect(page.get('[data-rule-impact]').text()).toContain('title');
        await button('common.cancel').trigger('click');
        await page.setProps({ policy, canUse: (purpose, name) => purpose !== 'export' || name !== 'title' });
        await page.get('[data-open-adopt]').trigger('click');
        expect(page.find('[data-adopt="export"]').exists()).toBe(false);
        expect(page.find('[data-rule-impact]').exists()).toBe(false);
      } finally {
        page.unmount();
      }
    }
  );

  it('edits the current export level in its cell without adopting the column or changing another access', async () => {
    const access = { operation: 'export', purpose: 'export', use: '' };
    const entry = { fieldId: 'title', access };
    const original = { ...entry, effect: 'allow', level: 'masked', maskId: 'contact' } as Api.FieldManagement.Rule;
    const neighbor = { ...original, access: { ...access, use: 'other' } };
    const document = {
      ...doc,
      rules: [original, neighbor],
      listAccesses: [entry],
      listFields: { ...doc.listFields!, export: ['title'] }
    };
    const { page, cell } = setup(document);
    try {
      await page.setProps({
        fields: [
          {
            fieldId: 'title',
            maskId: 'contact',
            bulkEligible: true,
            choices: [{ access, values: ['unset', 'masked', 'deny'] }]
          } as Api.FieldManagement.Field
        ]
      });
      const picker = () => cell('title', 'export').get('select');
      expect(picker().element.value).toBe('masked');
      await picker().setValue('deny');
      expect(page.emitted('rules')?.at(-1)?.[0]).toEqual([
        neighbor,
        { ...original, effect: 'deny', level: 'plain', maskId: null }
      ]);
      expect(page.emitted('change')).toBeUndefined();
      await page.setProps({ policy: null, disabled: true });
      expect(picker().element.value).toBe('masked');
      expect(picker().element.disabled).toBe(true);
    } finally {
      page.unmount();
    }
  });

  it('disables mode changes that would drop a locked explicit denial from the current draft', async () => {
    const fields = { ...doc.listFields!, update: ['nickname'] };
    const { page, button } = setup({ ...doc, listFields: fields }, { ...policy, update: ['nickname'] });
    try {
      await page.setProps({ canUse: (purpose, name) => purpose !== 'update' || name !== 'nickname' });
      await button('fieldPolicy.allow_selected').trigger('click');
      expect(button('fieldPolicy.startBlank').attributes('disabled')).toBeDefined();
      expect(button('fieldPolicy.copyEffective').attributes('disabled')).toBeDefined();
      expect(page.text()).toContain('fieldPolicy.matrixCannotSwitch');
      expect(page.emitted('change')).toBeUndefined();
    } finally {
      page.unmount();
    }
  });

  it('keeps a single managed import toggle independent of the field’s separately configured import action', async () => {
    const access = { operation: 'update', purpose: 'import', use: '' };
    const entry = { fieldId: 'title', access };
    const grant = { ...entry, effect: 'allow', level: 'plain', maskId: null } as Api.FieldManagement.Rule;
    const { page, cell, last } = setup(
      {
        ...doc,
        rules: [grant],
        listAccesses: [entry],
        listFields: { ...doc.listFields!, importCreate: ['title'], importUpdate: ['title'] }
      },
      { ...policy, importCreate: [] }
    );
    try {
      await page.setProps({
        fields: [
          {
            fieldId: 'title',
            bulkEligible: true,
            choices: [{ access, values: ['allow', 'deny', 'unset'] }]
          } as Api.FieldManagement.Field
        ]
      });
      await cell('title', 'import').get('input').setValue(false);
      expect(last().importCreate).toEqual(['title']);
      expect(page.emitted('rules')).toBeUndefined();
      expect(cell('title', 'import').get('select').element.value).toBe('allow');
      await page.get('[data-column="import"]').setValue(false);
      expect(page.emitted('rules')?.at(-1)?.[0]).toEqual([{ ...grant, effect: 'deny' }]);
      expect(last().importUpdate).toBeUndefined();
    } finally {
      page.unmount();
    }
  });

  it('shows the declared export mask ceiling even when an earlier individual grant requested plain text', async () => {
    const access = { operation: 'export', purpose: 'export', use: '' };
    const entry = { fieldId: 'user_email', access };
    const rule = { ...entry, effect: 'allow', level: 'plain', maskId: null } as Api.FieldManagement.Rule;
    const { page, cell } = setup({
      ...doc,
      rules: [rule],
      listAccesses: [entry],
      maskedFields: { export: ['user_email'] },
      listFields: { read: ['user_email'], query: [], export: ['user_email'] }
    });
    try {
      await page.setProps({
        fields: [
          {
            fieldId: 'user_email',
            maskId: 'email',
            choices: [{ access, values: ['plain', 'masked', 'deny', 'unset'] }]
          } as Api.FieldManagement.Field
        ]
      });
      const select = cell('user_email', 'export').get('select');
      expect(select.element.value).toBe('masked');
      expect(select.find('option[value="plain"]').exists()).toBe(false);
      expect(page.emitted('rules')).toBeUndefined();
    } finally {
      page.unmount();
    }
  });

  it('retains every unavailable legacy import branch when adopting one visible column', async () => {
    const fields = {
      ...doc.listFields!,
      importCreate: ['nickname'],
      importUpdate: ['nickname'],
      importRelations: ['role', 'department']
    };
    const { page, last, openColumn } = setup({ ...doc, listFields: fields });
    try {
      await page.setProps({ canUse: (purpose, field) => purpose !== 'importUpdate' && field !== 'role' });
      await openColumn('import');
      await page.get('[data-confirm-adopt]').trigger('click');
      expect(last()).toEqual({ ...policy, importCreate: [] });
    } finally {
      page.unmount();
    }
  });

  it('keeps a protected password grant when adopting create and refuses to flatten a protected explicit denial', async () => {
    const entry = { fieldId: 'password', access: { operation: 'create', purpose: 'management.create', use: '' } };
    const rule = { ...entry, effect: 'allow', level: 'plain', maskId: null } as Api.FieldManagement.Rule;
    const document = {
      ...doc,
      rules: [rule],
      listAccesses: [entry],
      sensitiveFields: ['password'],
      listFields: { ...doc.listFields!, create: ['title', 'password'] }
    };
    const { page, last, openColumn } = setup(document);
    try {
      await page.setProps({ fields: [{ fieldId: 'password', bulkEligible: false } as Api.FieldManagement.Field] });
      await openColumn('create');
      await page.get('[data-confirm-adopt]').trigger('click');
      expect(last()).toMatchObject({ create: [], sensitive: { create: ['password'] } });
      await page.setProps({ policy: { ...policy, mode: 'allow_selected' }, rules: [{ ...rule, effect: 'deny' }] });
      expect(page.find('[data-open-adopt]').exists()).toBe(false);
      expect(page.emitted('change')).toHaveLength(1);
    } finally {
      page.unmount();
    }
  });

  it('skips a protected field in row, column and full-table actions even when it is the only search match', async () => {
    const fields = { read: ['nickname'], query: [], create: ['nickname', 'password'] };
    const { page, cell, last } = setup(
      { ...doc, listFields: fields },
      { mode: 'allow_selected', read: [], query: [], create: [] }
    );
    try {
      await page.setProps({ fields: [{ fieldId: 'password', bulkEligible: false } as Api.FieldManagement.Field] });
      await page.get('input[aria-label="fieldPolicy.searchFields"]').setValue('password');
      expect(page.get('[data-batch="on"]').attributes('disabled')).toBeDefined();
      expect(page.get('[data-column="create"]').attributes('disabled')).toBeDefined();
      expect(page.get('[data-row="password"]').attributes('disabled')).toBeDefined();
      await cell('password', 'create').get('input').setValue(true);
      expect(last().create).toEqual(['password']);
    } finally {
      page.unmount();
    }
  });

  it('changes masked read independently and keeps an explicitly granted sensitive filter intact', async () => {
    const selections = { read: ['user_phone'], query: ['user_phone'] };
    const original = { ...policy, sensitive: selections };
    const { page, cell, last } = setup(
      { ...doc, listFields: selections, sensitiveFields: ['user_phone'], defaultMaskedRead: ['user_phone'] },
      original
    );
    try {
      const picker = cell('user_phone', 'read').get('select');
      expect(picker.findAll('option').map(v => v.text())).toEqual(['fieldPolicy.masked', 'fieldPolicy.hidden']);
      await picker.setValue('off');
      expect(last().read).toEqual(['user_phone']);
      expect(last().sensitive?.read).toEqual([]);
      expect(last().sensitive?.query).toEqual(['user_phone']);
    } finally {
      page.unmount();
    }
  });

  it('uses the permitted delivery level for each column even when a field has a mask identifier', async () => {
    const field = 'manufacturer';
    const fields = { read: [field], query: [], export: [field] };
    const { page, cell } = setup(
      { ...doc, objectId: 'product', listFields: fields },
      { mode: 'allow_selected', ...fields }
    );
    try {
      await page.setProps({
        fields: [
          {
            fieldId: field,
            readCap: 'plain',
            maskId: 'company/v1',
            choices: [
              {
                access: { operation: 'read', purpose: 'management.list', use: '' },
                values: ['unset', 'deny', 'plain', 'masked']
              },
              { access: { operation: 'export', purpose: 'export', use: '' }, values: ['unset', 'deny', 'masked'] }
            ]
          }
        ] as Api.FieldManagement.Field[]
      });
      expect(cell(field, 'read').get('input').element).toBeInstanceOf(HTMLInputElement);
      expect(cell(field, 'export').get('select').element).toBeInstanceOf(HTMLSelectElement);
    } finally {
      page.unmount();
    }
  });

  it('describes the separate relation assignment owner only on undeclared write cells proved by the catalog', async () => {
    const names = ['roles', 'departments', 'tag'];
    const fields = { read: names, query: [], create: ['tag'], update: [], importRelations: ['departments'] };
    const { page, cell } = setup({ ...doc, listFields: fields }, { ...policy, create: [], update: [] });
    try {
      const metadata = names.map(fieldId => ({
        fieldId,
        choices: [
          {
            access: { operation: 'replace', purpose: fieldId === 'roles' ? 'management.relations' : 'import', use: '' }
          }
        ]
      })) as Api.FieldManagement.Field[];
      await page.setProps({ fields: metadata });
      for (const name of names.slice(0, 2)) {
        for (const use of ['create', 'update']) {
          expect(cell(name, use).text()).toBe('—');
          expect(cell(name, use).get('[role="img"]').attributes('title')).toBe('fieldPolicy.matrixRelationOwner');
        }
      }
      expect(cell('tag', 'update').get('[role="img"]').attributes('title')).toBe('fieldPolicy.matrixUnsupported');
      expect(cell('roles', 'query').get('[role="img"]').attributes('title')).toBe('fieldPolicy.matrixUnsupported');
    } finally {
      page.unmount();
    }
  });

  it('groups import operations and explicitly expands only approved operations via a row check', async () => {
    const selections = {
      read: ['nickname', 'role'],
      query: [],
      create: ['nickname'],
      update: ['nickname'],
      importCreate: ['nickname'],
      importUpdate: ['nickname'],
      importRelations: ['role'],
      export: ['nickname']
    };
    const original = {
      mode: 'allow_selected',
      read: ['nickname'],
      query: [],
      create: [],
      update: [],
      importCreate: ['nickname'],
      importUpdate: [],
      importRelations: [],
      export: []
    } satisfies Policy;
    const { page, cell, last } = setup({ ...doc, listFields: selections }, original);
    try {
      expect(cell('role', 'create').text()).toBe('—');
      expect(cell('role', 'update').text()).toBe('—');
      expect((cell('nickname', 'import').get('input').element as HTMLInputElement).indeterminate).toBe(true);
      await page.get('[data-row="nickname"]').setValue(true);
      expect(last()).toMatchObject({
        ...original,
        create: ['nickname'],
        update: ['nickname'],
        importUpdate: ['nickname'],
        export: ['nickname']
      });
      await page.setProps({ disabled: true });
      expect(page.get('[data-batch="on"]').attributes('disabled')).toBeDefined();
    } finally {
      page.unmount();
    }
  });
});
