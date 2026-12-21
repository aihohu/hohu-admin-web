import { buildFieldMatrix, type MatrixPurpose } from '@/hooks/business/role-field-matrix';
import { matrixDeliveryIsMasked, ruleKey, ruleValue, selectionUse } from '@/hooks/business/field-policy-rules';

type Document = Api.FieldManagement.Document;
type Policy = Api.FieldManagement.ListPolicy;
type Rule = Api.FieldManagement.Rule;

type SummaryValue = { key: string; uses?: MatrixPurpose[] };
export type SummaryRow = {
  id: string;
  field?: string;
  purpose: string;
  before: SummaryValue;
  after: SummaryValue;
  addedImports?: MatrixPurpose[];
  access?: string;
};

type Setting = 'allow' | 'masked' | 'matrixExcluded' | 'matrixMixed';

function selectionReader(
  document: Document,
  policy: Policy | null | undefined,
  rules: Rule[],
  fields: Map<string, Api.FieldManagement.Field>
) {
  const matrix = policy ? buildFieldMatrix(document, policy) : null;
  // Legacy purposes retain individual grants until explicitly brought under the object mode.
  const allowed = new Map(rules.filter(rule => rule.effect === 'allow').map(rule => [ruleKey(rule), rule.level]));
  const individual = new Map<string, Set<Setting>>();
  for (const entry of document.listAccesses ?? []) {
    const purpose = selectionUse(entry.access);
    const key = JSON.stringify([entry.fieldId, purpose]);
    const states = individual.get(key) ?? new Set<Setting>();
    const level = allowed.get(ruleKey(entry));
    const isMasked = (purpose === 'export' || purpose === 'read') && level === 'masked';
    states.add(level ? (isMasked ? 'masked' : 'allow') : 'matrixExcluded');
    individual.set(key, states);
  }
  return (field: string, purpose: MatrixPurpose): Setting => {
    const configured = matrix?.configured(field, purpose);
    if (configured !== undefined) {
      if (!configured) return 'matrixExcluded';
      return (purpose === 'read' || purpose === 'export') &&
        matrixDeliveryIsMasked(document, field, purpose, fields.get(field))
        ? 'masked'
        : 'allow';
    }
    const states = individual.get(JSON.stringify([field, purpose]));
    if (!states) return 'matrixExcluded';
    return states.size === 1 ? [...states][0] : 'matrixMixed';
  };
}

/** Explain the submitted field configuration. Functional gates are checked separately by the server. */
export function fieldPreviewRows(
  document: Document,
  policy: Policy | null | undefined,
  rules: Rule[],
  catalogFields: readonly Api.FieldManagement.Field[] = []
): SummaryRow[] {
  const rows: SummaryRow[] = [];
  if (!document.listFields) return rows;
  const original = document.listPolicy;
  if (policy && original?.mode !== policy.mode) {
    rows.push({
      id: 'mode',
      purpose: 'previewMode',
      before: { key: original?.mode ?? 'previewLegacy' },
      after: { key: policy.mode }
    });
  }
  const fieldsById = new Map(catalogFields.map(field => [field.fieldId, field]));
  const originalRules = new Map(document.rules.map(rule => [ruleKey(rule), rule]));
  const nextRules = new Map(rules.map(rule => [ruleKey(rule), rule]));
  for (const entry of document.listAccesses ?? []) {
    const { fieldId, access } = entry;
    const purpose = selectionUse(access);
    if (policy?.[purpose] !== undefined) continue;
    const id = ruleKey(entry);
    const display = (rule?: Rule) => {
      const v = ruleValue(rule ? [rule] : [], fieldId, access);
      if (v === 'unset') return 'fieldChoiceUnset';
      if (v === 'deny' && purpose === 'export') return 'matrixNoExport';
      if (v === 'deny' && purpose === 'read') return 'hidden';
      if (
        v === 'plain' &&
        (purpose === 'read' || purpose === 'export') &&
        matrixDeliveryIsMasked(document, fieldId, purpose, fieldsById.get(fieldId))
      )
        return 'masked';
      return v;
    };
    const before = display(originalRules.get(id));
    const after = display(nextRules.get(id));
    if (before !== after)
      rows.push({ id, field: fieldId, purpose, access: access.use, before: { key: before }, after: { key: after } });
  }
  if (!policy) return rows;
  const before = selectionReader(document, original, document.rules, fieldsById);
  const after = selectionReader(document, policy, rules, fieldsById);
  const adoption = new Set<string>();
  const imports = new Map<string, MatrixPurpose[]>();
  const modes = Object.entries(document.listFields) as [MatrixPurpose, string[]][];
  for (const [purpose, fields] of modes) {
    if (original?.mode === policy.mode && original[purpose] === undefined && policy[purpose] !== undefined) {
      const column = purpose.startsWith('import') ? 'import' : purpose;
      if (!adoption.has(column)) {
        adoption.add(column);
        rows.push({
          id: 'adopt-' + column,
          purpose: column,
          before: { key: 'previewLegacy' },
          after: { key: policy.mode }
        });
      }
    }
    if (purpose.startsWith('import')) {
      for (const field of fields) {
        const parts = imports.get(field) ?? [];
        parts.push(purpose);
        imports.set(field, parts);
      }
      continue;
    }
    // Fields managed individually are explained by the signed rule differences.
    if (!policy[purpose]) continue;
    for (const field of fields) {
      const previous = before(field, purpose);
      const next = after(field, purpose);
      if (previous === next) continue;
      rows.push({
        id: JSON.stringify([field, purpose]),
        field,
        purpose,
        before: { key: previous === 'allow' && next === 'masked' ? 'plain' : previous },
        after: { key: previous === 'masked' && next === 'allow' ? 'plain' : next }
      });
    }
  }
  for (const [field, parts] of imports) {
    if (!parts.some(part => policy[part] !== undefined)) continue;
    const previous = parts.filter(part => before(field, part) === 'allow');
    const next = parts.filter(part => after(field, part) === 'allow');
    if (next.length === previous.length && next.every(part => previous.includes(part))) continue;
    const describe = (uses: MatrixPurpose[]): SummaryValue => {
      if (!uses.length) return { key: 'matrixExcluded' };
      if (uses.length === parts.length) return { key: 'allow' };
      return { key: 'previewPartial', uses };
    };
    rows.push({
      id: JSON.stringify([field, 'import']),
      field,
      purpose: 'import',
      before: describe(previous),
      after: describe(next),
      addedImports:
        previous.length && previous.length < parts.length ? next.filter(part => !previous.includes(part)) : []
    });
  }
  return rows;
}
