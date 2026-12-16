import { describe, expect, it } from 'vitest';
import { buildFieldMatrix, createModePolicy } from '../role-field-matrix';

type Document = Api.FieldManagement.Document;
type Policy = Api.FieldManagement.ListPolicy;
const document = {
  listFields: {
    read: ['nickname', 'phone', 'role'],
    query: ['nickname', 'role'],
    update: ['nickname'],
    importCreate: ['nickname'],
    importUpdate: ['nickname'],
    importRelations: ['role'],
    export: ['nickname', 'phone']
  },
  sensitiveFields: ['phone', 'role'],
  defaultMaskedRead: ['phone']
} as Document;
const restrict: Policy = { mode: 'restrict_selected', read: [], query: [], update: [], export: [] };

describe('role field matrix', () => {
  it('reserves catalog-protected fields for individual edits even when a bulk action matches a single cell', () => {
    const doc = {
      ...document,
      listFields: { read: [], query: [], create: ['password', 'nickname'] },
      sensitiveFields: ['password']
    };
    const policy: Policy = { mode: 'allow_selected', read: [], query: [], create: [] };
    const matrix = buildFieldMatrix(
      doc,
      policy,
      () => true,
      field => field !== 'password'
    );
    expect(matrix.summary(['password'], ['create'])).toBe('disabled');
    expect(matrix.cell('password', 'create')).toBe('off');
    expect(matrix.apply(['password'], ['create'], true)).toBe(policy);
    expect(matrix.apply(['password', 'nickname'], ['create'], true).create).toEqual(['nickname']);
    expect(matrix.apply(['password'], ['create'], true, false).create).toEqual(['password']);
  });
  it('uses only declared field-purpose pairs and keeps unadopted historical purposes intact', () => {
    const matrix = buildFieldMatrix(document, restrict);
    expect(matrix.columns).toEqual(['read', 'query', 'update', 'import', 'export']);
    expect(matrix.cell('role', 'update')).toBe('unsupported');
    expect(matrix.cell('phone', 'query')).toBe('unsupported');
    expect(matrix.cell('nothing', 'read')).toBe('unsupported');
    expect(matrix.cell('nickname', 'import')).toBe('unconfigured');
    expect(matrix.apply(['role', 'phone', 'nothing'], ['update', 'import'], true)).toBe(restrict);
    expect(matrix.hasSelection('phone')).toBe(false);
    const partiallyAdopted = { ...restrict, importCreate: [] };
    const legacy = buildFieldMatrix(document, partiallyAdopted);
    expect(legacy.cell('nickname', 'import')).toBe('on');
    expect(legacy.apply(['nickname'], ['import'], false)).toEqual({ ...partiallyAdopted, importCreate: ['nickname'] });
  });

  it('preserves explicit denies and models sensitive allow and masked defaults separately per purpose', () => {
    const before: Policy = { ...restrict, query: ['role'], sensitive: { read: ['phone'], export: ['phone'] } };
    const matrix = buildFieldMatrix(document, before);
    expect(matrix.cell('phone', 'read')).toBe('on');
    expect(matrix.cell('role', 'read')).toBe('off');
    expect(matrix.cell('role', 'query')).toBe('off');
    expect(matrix.hasSelection('role')).toBe(true);
    expect(matrix.apply(['role'], ['query'], false)).toBe(before);
    const after = matrix.apply(['phone'], ['read'], false);
    expect(after.read).toEqual(['phone']);
    expect(after.sensitive?.read).toEqual([]);
    expect(after.sensitive?.export).toEqual(['phone']);
    expect(before.sensitive?.read).toEqual(['phone']);
    const restored = buildFieldMatrix(document, after).apply(['role'], ['query'], true);
    expect(restored.query).toEqual([]);
    expect(restored.sensitive?.query).toEqual(['role']);
    expect(restored.read).toEqual(['phone']);
    expect(buildFieldMatrix(document, after).cell('phone', 'export')).toBe('blockedRead');
  });

  it('shows mixed partial imports and expands only declared, adopted, available uses on explicit select', () => {
    const partial: Policy = { ...restrict, importCreate: [], importUpdate: ['nickname'], importRelations: [] };
    const canUse = (_purpose: keyof Api.FieldManagement.FieldSelections, field: string) => field !== 'role';
    const matrix = buildFieldMatrix(document, partial, canUse);
    expect(matrix.cell('role', 'import')).toBe('unavailable');
    expect(matrix.cell('nickname', 'import')).toBe('mixed');
    expect(matrix.summary(['nickname', 'role'], ['import'])).toBe('mixed');
    const result = matrix.apply(['nickname', 'role'], ['import'], true);
    expect(result).toEqual({ ...partial, importUpdate: [] });
    expect(partial.importUpdate).toEqual(['nickname']);
    expect(buildFieldMatrix(document, result, canUse).summary(['nickname', 'role'], ['import'])).toBe('on');
    expect(matrix.summary(['role'], ['import'])).toBe('disabled');
  });

  it('batches matching fields across pages and orders read/export to enforce read eligibility', () => {
    const fields = Array.from({ length: 1024 }, (_, i) => `f${String(i).padStart(4, '0')}`);
    const doc: Document = { ...document, listFields: { read: fields, query: [], export: fields } };
    const before: Policy = { mode: 'allow_selected', read: [], query: [], export: [] };
    const matched = fields.filter(f => f.startsWith('f0'));
    const matrix = buildFieldMatrix(doc, before);
    expect(matrix.summary(fields, ['read'])).toBe('off');
    const after = matrix.apply(matched, ['export', 'read'], true);
    expect(after.read).toEqual(matched);
    expect(after.export).toEqual(matched);
    expect(after.query).toEqual([]);
    const model = buildFieldMatrix(doc, after);
    expect(model.hasSelection(matched[400])).toBe(true);
    expect(model.summary(fields, ['read'])).toBe('mixed');
    expect(model.apply(matched, ['read', 'export'], false)).toEqual(before);
    expect(model.apply(matched, ['read'], true)).toBe(after);
  });

  it('initializes modes from declared fields or the verified copy, including all pages and only available uses', () => {
    const doc = { ...document, copyFields: { read: ['role', 'phone', 'nickname', 'unknown'], query: ['role'] } };
    const select = createModePolicy(doc, 'allow_selected', true, (_purpose, f) => f !== 'role');
    expect(select).toEqual({
      mode: 'allow_selected',
      read: ['nickname', 'phone'],
      query: [],
      update: [],
      importCreate: [],
      importUpdate: [],
      export: []
    });
    expect(createModePolicy(document, 'allow_selected', true)).toBeNull();
    expect(createModePolicy(doc, 'allow_selected')?.read).toEqual([]);
    expect(createModePolicy(doc, 'restrict_selected')?.sensitive).toBeUndefined();
    expect(createModePolicy({} as Document, 'allow_selected')).toBeNull();
  });

  it('preserves signed grants for unavailable fields and leaves previously independent uses untouched', () => {
    const doc = { ...document, sensitiveFields: ['role'], defaultMaskedRead: [] };
    const before: Policy = {
      mode: 'allow_selected',
      read: ['nickname', 'role'],
      query: ['role'],
      export: ['nickname']
    };
    const gate = (_purpose: keyof Api.FieldManagement.FieldSelections, field: string) => field !== 'role';
    const followed = createModePolicy(doc, 'restrict_selected', false, gate, before);
    expect(followed).toEqual({
      mode: 'restrict_selected',
      read: [],
      query: [],
      export: [],
      sensitive: { read: ['role'], query: ['role'] }
    });
    expect(createModePolicy(doc, 'allow_selected', false, gate, followed!)).toEqual({
      mode: 'allow_selected',
      read: ['role'],
      query: ['role'],
      export: []
    });
    expect(createModePolicy(doc, 'allow_selected', false, () => false, { ...restrict, read: ['nickname'] })).toBeNull();
    expect(
      createModePolicy(doc, 'restrict_selected', false, () => false, { mode: 'allow_selected', read: [], query: [] })
    ).toBeNull();
  });

  it('keeps individual-only grants through mode changes, including when the active copy differs from the draft', () => {
    const doc: Document = {
      ...document,
      listFields: { read: [], query: [], create: ['password', 'nickname'] },
      copyFields: { read: [], query: [], create: ['password', 'nickname'] },
      sensitiveFields: ['password']
    };
    const denied: Policy = { mode: 'restrict_selected', read: [], query: [], create: ['password'] };
    const gate = () => true;
    const bulk = (field: string) => field !== 'password';
    const start = (draft: Policy, mode: Policy['mode'], copy = false) =>
      createModePolicy(
        doc,
        mode,
        copy,
        gate,
        draft,
        [],
        new Map([
          [
            'password',
            {
              fieldId: 'password',
              bulkEligible: false,
              structural: false,
              labelKey: undefined,
              readCap: 'hidden',
              maskId: null,
              valueType: 'string',
              choices: [],
              sources: []
            }
          ]
        ])
      );
    expect(start(denied, 'allow_selected', true)).toBeNull();
    expect(start(denied, 'allow_selected')).toBeNull();
    const withheld = { ...denied, create: [] };
    expect(start(withheld, 'allow_selected', true)?.create).toEqual(['nickname']);
    const individuallyAllowed = buildFieldMatrix(doc, denied, gate, bulk).apply(['password'], ['create'], true, false);
    const blank = start(individuallyAllowed, 'allow_selected')!;
    expect(blank.create).toEqual(['password']);
    expect(start(blank, 'restrict_selected')?.sensitive?.create).toEqual(['password']);
  });

  it('compares legacy delivery levels before adopting a protected read', () => {
    const entry = { fieldId: 'user_phone', access: { operation: 'read', purpose: 'management.read', use: '' } };
    const raw: Api.FieldManagement.Rule = { ...entry, effect: 'allow', level: 'plain', maskId: null };
    const masked: Api.FieldManagement.Rule = { ...raw, level: 'masked', maskId: 'phone/v1' };
    const doc: Document = {
      ...document,
      objectId: 'system.user',
      maskedFields: { read: ['user_phone'] },
      listFields: { read: ['user_phone'], query: [] },
      rules: [raw],
      listAccesses: [entry]
    };
    const gate = () => false;
    expect(createModePolicy(doc, 'allow_selected', false, gate)).toBeNull();
    expect(createModePolicy(doc, 'allow_selected', false, gate, null, [masked])?.read).toEqual(['user_phone']);
    const another = { ...doc, objectId: 'sample.contact', maskedFields: {}, defaultMaskedRead: [] };
    expect(createModePolicy(another, 'allow_selected', false, gate, null, [masked])).toBeNull();
    expect(createModePolicy(another, 'allow_selected', false, gate)?.read).toEqual(['user_phone']);
  });

  it('checks each old access for mandatory read/query, without consulting clipped copy fields', () => {
    const read = { operation: 'read', purpose: 'management.read', use: '' };
    const query = { operation: 'eq', purpose: 'management.query', use: 'filter' };
    const sort = { ...query, operation: 'sort', use: 'sort' };
    const field = (access: typeof read) => ({ fieldId: 'role', access });
    const grant: Api.FieldManagement.Rule = { ...field(read), effect: 'allow', level: 'plain', maskId: null };
    const doc: Document = {
      ...document,
      listFields: { read: ['role'], query: ['role'], update: ['role'] },
      listAccesses: [field(read), field(query), field(sort)],
      rules: [grant]
    };
    const gate = () => false;
    expect(createModePolicy(doc, 'allow_selected', false, gate)).toEqual({
      mode: 'allow_selected',
      read: ['role'],
      query: []
    });
    expect(
      createModePolicy(doc, 'allow_selected', false, gate, null, [...doc.rules, { ...grant, access: sort }])
    ).toBeNull();
    expect(createModePolicy(doc, 'restrict_selected', false, gate, null, [{ ...grant, effect: 'deny' }])).toEqual({
      mode: 'restrict_selected',
      read: ['role'],
      query: []
    });
  });
});
