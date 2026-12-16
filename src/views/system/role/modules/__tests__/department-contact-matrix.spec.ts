import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import DepartmentContactMatrix from '../department-contact-matrix.vue';

vi.mock('@/locales', () => ({ $t: (key: string) => key }));

type Field = Api.FieldManagement.Field;
type Rule = Api.FieldManagement.Rule;
type Choice = Api.FieldManagement.Choice;
type Use = 'read' | 'create' | 'update';
const access = (operation: Use) => ({ operation, purpose: `management.${operation}`, use: '' });
const choice = (operation: Use): Choice => ({
  access: access(operation),
  values: operation === 'read' ? ['unset', 'deny', 'masked'] : ['unset', 'deny', 'allow'],
  safeRecommendation: false
});
const contact = (fieldId: string, uses: Use[]): Field => ({
  fieldId,
  choices: uses.map(choice),
  sources: [],
  maskId: fieldId + '/v1',
  readCap: 'masked',
  valueType: 'string',
  structural: false,
  bulkEligible: true
});
const fields = [
  contact('email', ['read', 'create', 'update']),
  contact('phone', ['read', 'create']),
  contact('dept_name', ['read'])
];
const rule = (fieldId: string, operation: Use, masked = false): Rule => ({
  fieldId,
  access: access(operation),
  effect: 'allow',
  level: masked ? 'masked' : 'plain',
  maskId: masked ? fieldId + '/v1' : null
});
const maskedPhone = rule('phone', 'read', true);
const legacy = rule('dept_name', 'read');
const document = {
  objectId: 'system.dept',
  departmentContactDefaults: true,
  ruleFields: { read: ['phone', 'email'], create: ['phone', 'email'], update: ['email'] },
  departmentDefaults: false
} as Api.FieldManagement.Document;
function setup(
  rules: Rule[],
  canUse: (p: keyof Api.FieldManagement.FieldSelections, f: string) => boolean = () => true
) {
  return mount(DepartmentContactMatrix, {
    props: {
      document,
      rules,
      object: { objectId: document.objectId, fields } as Api.FieldManagement.Object,
      disabled: false,
      canUse
    }
  });
}

describe('department contact field matrix', () => {
  it('renders the fields and purposes declared by the department module', async () => {
    const page = setup([legacy]);
    const field = contact('support_contact', ['read', 'create', 'update']);
    await page.setProps({
      document: { ...document, ruleFields: { read: [field.fieldId], update: [field.fieldId] } },
      object: { objectId: document.objectId, fields: [...fields, field] } as Api.FieldManagement.Object
    });
    expect(page.findAll('tbody [data-row]').map(row => row.attributes('data-row'))).toEqual([field.fieldId]);
    expect(page.find('[data-column="create"]').exists()).toBe(false);
    await page.get('[data-batch="on"]').trigger('click');
    expect(page.emitted('change')!.at(-1)![0]).toEqual([
      legacy,
      rule(field.fieldId, 'read', true),
      rule(field.fieldId, 'update')
    ]);
  });
  it('keeps protected legacy bindings and distinguishes absent rules from granted masked reads', async () => {
    const page = setup([maskedPhone, legacy]);
    expect(page.findAll('tbody [data-row]').map(r => r.attributes('data-row'))).toEqual(['email', 'phone']);
    const read = (field: string) => page.get(`td[data-field="${field}"][data-purpose="read"] select`);
    expect((read('email').element as HTMLSelectElement).value).toBe('off');
    expect((read('phone').element as HTMLSelectElement).value).toBe('on');
    expect(
      read('phone')
        .findAll('option')
        .map(o => o.text())
    ).toEqual(['fieldPolicy.masked', 'fieldPolicy.hidden']);
    await read('phone').setValue('off');
    const result = page.emitted('change')!.at(-1)![0] as Rule[];
    expect(result).toContainEqual(legacy);
    expect(result).toContainEqual({ ...maskedPhone, effect: 'deny', level: 'plain', maskId: null });
    expect(page.props('rules')).toEqual([maskedPhone, legacy]);
  });

  it('changes only editable contact choices for filtered field, column and global requests', async () => {
    const page = setup([legacy], (p, f) => !(p === 'update' && f === 'email'));
    const search = page.get('input[type="text"]');
    await search.setValue('phone');
    await page.get('[data-batch="on"]').trigger('click');
    const result = page.emitted('change')!.at(-1)![0] as Rule[];
    expect(result).toEqual(expect.arrayContaining([legacy, maskedPhone, rule('phone', 'create')]));
    expect(result).toHaveLength(3);
    await page.setProps({ rules: result });
    expect(page.get('td[data-field="phone"][data-purpose="update"]').text()).toBe('—');
    await search.setValue('');
    expect(page.get('td[data-field="email"][data-purpose="update"]').text()).toBe('fieldPolicy.matrixNoFunction');
    await page.get('[data-column="create"]').setValue(true);
    const granted = page.emitted('change')!.at(-1)![0] as Rule[];
    expect(granted).toEqual(expect.arrayContaining([...result, rule('email', 'create')]));
    await page.setProps({ rules: granted, disabled: true });
    expect((page.get('[data-row="email"]').element as HTMLInputElement).disabled).toBe(true);
  });
});

describe('department matrix with the original per-access rules', () => {
  const originalEmail = { ...rule('email', 'read'), level: 'plain' } as Rule;
  const filter: Choice = {
    access: { purpose: 'management.query', operation: 'eq', use: 'filter' },
    values: ['unset', 'deny', 'allow'],
    safeRecommendation: false
  };
  const sort: Choice = { ...filter, access: { ...filter.access, operation: 'sort', use: 'sort' } };
  const deptName = { ...contact('dept_name', ['read']), choices: [choice('read'), filter, sort] };
  const sorted: Rule = { ...rule('dept_name', 'update'), access: sort.access };
  const oldDocument = { ...document, departmentContactDefaults: false };
  async function original() {
    const page = setup([originalEmail, sorted]);
    const email = {
      ...fields[0],
      choices: [{ ...choice('read'), values: ['unset', 'deny', 'plain', 'masked'] as Choice['values'] }]
    };
    await page.setProps({
      document: oldDocument,
      object: {
        ...page.props('object'),
        fields: [email, fields[1], deptName, { ...deptName, fieldId: 'fixed', structural: true }]
      }
    });
    return page;
  }
  it('keeps original contact levels without exposing unrelated historical query choices', async () => {
    const page = await original();
    const control = page.get('td[data-field="email"][data-purpose="read"] select');
    expect((control.element as HTMLSelectElement).value).toBe('plain');
    expect(page.find('[data-row="dept_name"]').exists()).toBe(false);
    expect(page.find('[data-column="query"]').exists()).toBe(false);
    await control.setValue('deny');
    expect(page.emitted('change')!.at(-1)![0]).toEqual([sorted, { ...originalEmail, effect: 'deny' }]);
    await control.setValue('unset');
    expect(page.emitted('change')!.at(-1)![0]).toEqual([sorted]);
  });
  it('limits bulk edits to declared contacts, preserving other levels and rules', async () => {
    const page = await original();
    await page.get('[data-batch="on"]').trigger('click');
    const after = page.emitted('change')!.at(-1)![0] as Rule[];
    expect(after).toEqual([originalEmail, sorted, maskedPhone, rule('phone', 'create')]);
    await page.setProps({ rules: after, canUse: () => false });
    expect(page.get('[data-column="read"]').attributes('disabled')).toBeDefined();
    expect(page.get('[data-batch="on"]').attributes('disabled')).toBeDefined();
    await page.setProps({ document: { ...oldDocument, ruleFields: undefined }, canUse: () => true });
    expect(page.findAll('[data-row]')).toHaveLength(0);
  });
});
