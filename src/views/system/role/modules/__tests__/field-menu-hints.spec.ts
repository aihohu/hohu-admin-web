import { describe, expect, it } from 'vitest';
import { fieldMenuHints } from '../field-menu-hints';

describe('field menu hints', () => {
  function document(overrides: Partial<Api.FieldManagement.Document> = {}) {
    return {
      role: { roleId: '201', status: '1' },
      objectId: 'system.user',
      actionGrants: { read: true, importCreate: false, importRelations: false },
      actionMenuIds: { read: ['a', 'b'], importCreate: ['import'], importRelations: ['import'] },
      listFields: { read: ['nickname'], query: [], importCreate: ['nickname'], importRelations: ['roles'] },
      ...overrides
    } as Api.FieldManagement.Document;
  }

  it('does not claim that changing equivalent bindings or a redundant grant changes an effective function', () => {
    const doc = document();
    expect(fieldMenuHints(doc, new Set(['a']), new Set(['b']))('read')).toBeUndefined();
    expect(fieldMenuHints(doc, new Set(), new Set(['a']))('read')).toBeUndefined();
    expect(fieldMenuHints(doc)('read')).toBeUndefined();
  });

  it('uses the actual role state and keeps extra field requirements separate from the menu change', () => {
    const doc = document({ unavailableFields: { importRelations: ['roles'] } });
    expect(fieldMenuHints(doc, new Set(['import']), new Set(['import']))('import', 'nickname')).toBe(
      'menuNeedsUserImport'
    );
    const changed = fieldMenuHints(doc, new Set(), new Set(['import']));
    expect(changed('import', 'nickname')).toBe('menuGrantPending');
    expect(changed('import', 'roles')).toBe('menuNeedsRoleAssignment');
    expect(
      fieldMenuHints(document({ role: { roleId: '201', status: '0' } }), new Set(), new Set(['import']))('import')
    ).toBe('menuRoleInactive');
  });
});
