import type { InjectionKey } from 'vue';
import type { MatrixColumn, MatrixPurpose } from '@/hooks/business/role-field-matrix';

type MenuHint =
  | 'menuGrantPending'
  | 'menuRemovalPending'
  | 'menuFunctionUnavailable'
  | 'menuNeedsUserImport'
  | 'menuNeedsRoleAssignment'
  | 'menuRoleInactive';
type MenuHints = (column: MatrixColumn, field?: string) => MenuHint | undefined;

export const fieldMenuHintsKey: InjectionKey<MenuHints> = Symbol('fieldMenuHints');

// These hints describe edits to the primary menu. The server evaluates the complete grant on save.
export function fieldMenuHints(
  doc: Api.FieldManagement.Document | null,
  original?: ReadonlySet<string>,
  checked?: ReadonlySet<string>
): MenuHints {
  if (!doc?.actionGrants) return () => undefined;
  const columns = new Map<MatrixColumn, { hint?: MenuHint; fields?: Set<string>; blocked: Set<string> }[]>();
  for (const purpose of Object.keys(doc.actionGrants) as MatrixPurpose[]) {
    const allowed = doc.actionGrants[purpose];
    const ids = doc.actionMenuIds?.[purpose];
    let hint: MenuHint | undefined;
    if (!allowed && doc.role.status && doc.role.status !== '1') {
      hint = 'menuRoleInactive';
    } else if (checked && original && ids?.length) {
      const saved = ids.some(id => original.has(id));
      const selected = ids.some(id => checked.has(id));
      if (selected && !saved && !allowed) hint = 'menuGrantPending';
      else if (!selected && saved) hint = 'menuRemovalPending';
      else if (selected && !allowed)
        hint =
          doc.objectId === 'system.user' && purpose.startsWith('import')
            ? 'menuNeedsUserImport'
            : 'menuFunctionUnavailable';
    }
    const blocked = doc.unavailableFields?.[purpose] ?? [];
    if (!hint && !blocked.length) continue;
    const column = purpose.startsWith('import') ? 'import' : (purpose as MatrixColumn);
    const entries = columns.get(column) ?? [];
    const names = doc.listFields?.[purpose];
    entries.push({ hint, fields: names ? new Set(names) : undefined, blocked: new Set(blocked) });
    columns.set(column, entries);
  }
  return (column, field) => {
    for (const part of columns.get(column) ?? []) {
      if (field && part.fields && !part.fields.has(field)) continue;
      if (field && part.blocked.has(field))
        return doc.objectId === 'system.user' && column === 'import' && field === 'roles'
          ? 'menuNeedsRoleAssignment'
          : 'menuFunctionUnavailable';
      if (part.hint) return part.hint;
    }
    return undefined;
  };
}

/** AND across requirements, OR across enabled menus for the same function code.
 * This projection only controls the editor. Server-side grants stay authoritative.
 */
export function projectedMenuGrants(doc: Api.FieldManagement.Document, checked: ReadonlySet<string>) {
  const grants = { ...doc.actionGrants };
  const unavailable = { ...doc.unavailableFields };
  for (const [key, groups] of Object.entries(doc.menuRequirements ?? {})) {
    const purpose = key as MatrixPurpose;
    grants[purpose] = groups.every(ids => ids.some(id => checked.has(id)));
    const fields = doc.fieldMenuRequirements?.[purpose];
    if (!fields) continue;
    const blocked = new Set(unavailable[purpose] ?? []);
    for (const [name, ids] of Object.entries(fields)) {
      if (ids.some(id => checked.has(id))) blocked.delete(name);
      else blocked.add(name);
    }
    unavailable[purpose] = [...blocked];
  }
  return { ...doc, actionGrants: grants, unavailableFields: unavailable };
}
