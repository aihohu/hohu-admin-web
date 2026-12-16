import { describe, expect, it } from 'vitest';
import { fieldChoiceMatrix } from '@/views/system/role/modules/field-choice-matrix';
import { ruleKey, setRule, fingerprint, accessUse, matrixDeliveryIsMasked } from '../field-policy-rules';

const read = { operation: 'read', purpose: 'management.read', use: '' };
const write = { operation: 'update', purpose: 'management.update', use: '' };
const field = {
  fieldId: 'user_email',
  maskId: 'email/v1',
  structural: false,
  bulkEligible: true,
  choices: [
    { access: read, values: ['unset', 'deny', 'masked', 'plain'], safeRecommendation: true },
    { access: write, values: ['unset', 'deny', 'allow'], safeRecommendation: false }
  ]
} as Api.FieldManagement.Field;

function matrix(rules: Api.FieldManagement.Rule[], fields = [field]) {
  return fieldChoiceMatrix(
    fields,
    rules,
    () => true,
    () => true
  );
}

describe('catalog-constrained local bulk draft', () => {
  it('uses the module mask cap independently for viewing and exporting a field', () => {
    const doc = {
      objectId: 'system.user',
      maskedFields: { export: ['support_contact'] }
    } as Api.FieldManagement.Document;
    expect(matrixDeliveryIsMasked(doc, 'support_contact', 'export')).toBe(true);
    expect(matrixDeliveryIsMasked(doc, 'support_contact', 'read')).toBe(false);
  });
  it('compares canonical rule values independent of JSON property order', () => {
    const original = setRule([], field, read, 'masked')[0];
    const reordered = {
      maskId: original.maskId,
      effect: original.effect,
      level: original.level,
      access: { use: '', purpose: 'management.read', operation: 'read' },
      fieldId: original.fieldId
    };
    expect(fingerprint([original])).toBe(fingerprint([reordered]));
    expect(accessUse({ operation: 'create', purpose: 'import', use: '' })).toBe('importCreate');
    expect(accessUse({ operation: 'replace', purpose: 'import', use: '' })).toBe('importUpdate');
    expect(accessUse({ operation: 'eq', purpose: 'import', use: 'match' })).toBe('importMatch');
  });
  it('defaults sensitive allow to masked and limits changes to the selected column', () => {
    const result = matrix([]).apply(['user_email'], ['read'], true, true);
    expect(result).toEqual([
      { fieldId: 'user_email', access: read, effect: 'allow', level: 'masked', maskId: 'email/v1' }
    ]);
  });
  it('leaves an explicit deny untouched outside the declared choices', () => {
    const denied = setRule([], field, read, 'deny');
    const selected = fieldChoiceMatrix(
      [field],
      denied,
      (_, c) => c.access === write,
      () => true
    );
    expect(selected.apply(['user_email'], ['read'], true, true)).toEqual(denied);
    expect(selected.apply(['user_email'], selected.columns, true, true)).toEqual(
      setRule(denied, field, write, 'allow')
    );
  });
  it('skips structural and write-only secrets in bulk', () => {
    const selected = matrix(
      [],
      [
        { ...field, structural: true },
        { ...field, fieldId: 'password', bulkEligible: false }
      ]
    );
    expect(selected.apply(['user_email', 'password'], ['update'], true, true)).toEqual([]);
  });
  it('writes explicit denies and never mutates original or accepts unsupported grants', () => {
    const original = setRule([], field, read, 'masked');
    const changed = matrix(original).apply(['user_email'], ['read'], false, true);
    expect(changed[0].effect).toBe('deny');
    expect(original[0].effect).toBe('allow');
    expect(setRule(original, field, read, 'allow')).toEqual(original);
    expect(ruleKey(original[0])).toBe(
      ruleKey({ ...original[0], access: { use: '', purpose: 'management.read', operation: 'read' } })
    );
  });
});
