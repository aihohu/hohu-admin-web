import { matrixDeliveryIsMasked, ruleKey, selectionUse } from './field-policy-rules';

type Document = Api.FieldManagement.Document;
type Policy = Api.FieldManagement.ListPolicy;
export type MatrixPurpose = keyof Api.FieldManagement.FieldSelections;
export type MatrixColumn = Exclude<MatrixPurpose, `import${string}`> | 'import';
export type MatrixState =
  | 'unsupported'
  | 'legacy'
  | 'unconfigured'
  | 'unavailable'
  | 'blockedRead'
  | 'off'
  | 'mixed'
  | 'on';
export type MatrixGate = (purpose: MatrixPurpose, field: string) => boolean;

const order: MatrixColumn[] = ['read', 'query', 'create', 'update', 'import', 'export'];
const imports: MatrixPurpose[] = ['importCreate', 'importUpdate', 'importMatch', 'importRelations'];

function entries(lists: Partial<Api.FieldManagement.FieldSelections>) {
  return Object.entries(lists) as [MatrixPurpose, string[]][];
}

type Index = Map<MatrixPurpose, Set<string>>;
function index(lists: Partial<Api.FieldManagement.FieldSelections>): Index {
  return new Map(entries(lists).map(([purpose, names]) => [purpose, new Set(names)]));
}

export function summarizeFieldCells(
  names: readonly string[],
  cols: readonly MatrixColumn[],
  cell: (field: string, column: MatrixColumn) => MatrixState
): 'off' | 'on' | 'mixed' | 'disabled' {
  let on = false;
  let off = false;
  for (const name of names) {
    for (const col of cols) {
      const state = cell(name, col);
      if (state === 'mixed') return 'mixed';
      on ||= state === 'on';
      off ||= state === 'off';
      if (on && off) return 'mixed';
    }
  }
  if (on) return 'on';
  return off ? 'off' : 'disabled';
}

export function independentRuleFields(document: Document, rules = document.rules ?? []): Index {
  const exact = new Set(rules.map(ruleKey));
  const result: Index = new Map();
  for (const entry of document.listAccesses ?? []) {
    if (!exact.has(ruleKey(entry))) continue;
    const purpose = selectionUse(entry.access);
    const fields = result.get(purpose) ?? new Set<string>();
    fields.add(entry.fieldId);
    result.set(purpose, fields);
  }
  return result;
}

export function buildFieldMatrix<P extends Policy | null>(
  document: Document,
  policy: P,
  canUse: MatrixGate = () => true,
  bulkEligible: (field: string) => boolean = () => true,
  independent = independentRuleFields(document)
) {
  const declared = index(document.listFields ?? {});
  const sensitive = new Set(document.sensitiveFields);
  const maskedDefaults = new Set(document.defaultMaskedRead);
  const selected: Index = new Map();
  for (const purpose of declared.keys()) {
    if (policy?.[purpose] !== undefined) selected.set(purpose, new Set(policy[purpose]));
  }
  const grants = index(policy?.sensitive ?? {});
  const restricted = policy?.mode === 'restrict_selected';
  const fields = Array.from(new Set(Array.from(declared.values()).flatMap(names => [...names])));
  const columns = order.filter(col =>
    col === 'import' ? imports.some(purpose => declared.has(purpose)) : declared.has(col)
  );

  function effect(field: string, purpose: MatrixPurpose, selections = selected, explicit = grants) {
    if (!declared.get(purpose)?.has(field) || !selections.has(purpose)) return undefined;
    const listed = selections.get(purpose)!.has(field);
    if (!restricted) return listed ? 'allow' : 'unset';
    if (listed) return 'deny';
    if (!sensitive.has(field) || (purpose === 'read' && maskedDefaults.has(field)) || explicit.get(purpose)?.has(field))
      return 'allow';
    return 'unset';
  }

  function configured(field: string, purpose: MatrixPurpose, selections = selected, explicit = grants) {
    const value = effect(field, purpose, selections, explicit);
    return value === undefined ? undefined : value === 'allow';
  }

  function parts(field: string, col: MatrixColumn): MatrixPurpose[] {
    return (col === 'import' ? imports : [col]).filter(p => declared.get(p)?.has(field));
  }

  function cell(field: string, col: MatrixColumn, selections = selected, explicit = grants): MatrixState {
    const supported = parts(field, col);
    if (!supported.length) return 'unsupported';
    const available = supported.filter(purpose => canUse(purpose, field));
    if (!available.length) return 'unavailable';
    const managed = available.filter(purpose => selections.has(purpose));
    if (!managed.length)
      return available.some(purpose => independent.get(purpose)?.has(field)) ? 'legacy' : 'unconfigured';
    if (col === 'export' && (!canUse('read', field) || !configured(field, 'read', selections, explicit))) {
      return 'blockedRead';
    }
    const allowed = managed.filter(purpose => configured(field, purpose, selections, explicit));
    if (!allowed.length) return 'off';
    return allowed.length === managed.length ? 'on' : 'mixed';
  }

  function hasSelection(field: string) {
    for (const [purpose, options] of declared) {
      if (!options.has(field) || !selected.has(purpose)) continue;
      if (selected.get(purpose)!.has(field)) return true;
      if (grants.get(purpose)?.has(field) && !(purpose === 'read' && maskedDefaults.has(field))) return true;
    }
    return false;
  }

  function summary(names: readonly string[], cols: readonly MatrixColumn[]) {
    return summarizeFieldCells(names.filter(bulkEligible), cols, cell);
  }

  function apply(names: readonly string[], cols: readonly MatrixColumn[], on: boolean, bulk = true): Policy | P {
    if (!policy) return policy;
    const selection = new Map(selected);
    const explicit = new Map(grants);
    const changedSelection = new Set<MatrixPurpose>();
    const changedGrants = new Set<MatrixPurpose>();

    function write(
      target: Index,
      changed: Set<MatrixPurpose>,
      purpose: MatrixPurpose,
      field: string,
      include: boolean
    ) {
      if (Boolean(target.get(purpose)?.has(field)) === include) return;
      if (!changed.has(purpose)) {
        target.set(purpose, new Set(target.get(purpose)));
        changed.add(purpose);
      }
      const values = target.get(purpose)!;
      if (include) values.add(field);
      else values.delete(field);
    }

    // Grant read before export, and remove export before read when both are selected.
    const ordered = order.filter(col => cols.includes(col));
    if (!on) ordered.reverse();
    const targets = bulk ? names.filter(bulkEligible) : names;
    for (const col of ordered) {
      for (const field of targets) {
        const state = cell(field, col, selection, explicit);
        if (state !== 'mixed' && state !== (on ? 'off' : 'on')) continue;
        for (const purpose of parts(field, col)) {
          if (
            !selection.has(purpose) ||
            !canUse(purpose, field) ||
            configured(field, purpose, selection, explicit) === on
          )
            continue;
          write(selection, changedSelection, purpose, field, restricted ? !on : on);
          if (restricted && sensitive.has(field)) {
            write(explicit, changedGrants, purpose, field, on && !(purpose === 'read' && maskedDefaults.has(field)));
          }
        }
      }
    }
    if (!changedSelection.size && !changedGrants.size) return policy;
    const result: Policy = { ...policy };
    for (const purpose of changedSelection) result[purpose] = [...selection.get(purpose)!].sort();
    if (changedGrants.size) {
      result.sensitive = { ...policy.sensitive };
      for (const purpose of changedGrants) result.sensitive[purpose] = [...explicit.get(purpose)!].sort();
    }
    return result;
  }

  return { fields, columns, cell, apply, effect, configured, hasSelection, summary };
}

type SignedEffect = 'allow' | 'deny' | 'unset' | 'mixed';
type Metadata = ReadonlyMap<string, Api.FieldManagement.Field>;

/** Several legacy accesses (e.g. filtering and sorting) can share one matrix cell. */
function legacyEffects(document: Document, rules: Api.FieldManagement.Rule[], metadata: Metadata) {
  const grants = new Map(rules.map(rule => [ruleKey(rule), rule]));
  const effects = new Map<MatrixPurpose, Map<string, SignedEffect>>();
  for (const entry of document.listAccesses ?? []) {
    const purpose = selectionUse(entry.access);
    const fields = effects.get(purpose) ?? new Map<string, SignedEffect>();
    const rule = grants.get(ruleKey(entry));
    let effect: SignedEffect = rule?.effect ?? 'unset';
    if (rule?.effect === 'allow' && (purpose === 'read' || purpose === 'export')) {
      const masked = matrixDeliveryIsMasked(document, entry.fieldId, purpose, metadata.get(entry.fieldId));
      if ((rule.level === 'masked') !== masked) effect = 'mixed';
    }
    const previous = fields.get(entry.fieldId);
    fields.set(entry.fieldId, previous && previous !== effect ? 'mixed' : effect);
    effects.set(purpose, fields);
  }
  return effects;
}

export function modeSelections(
  document: Document,
  mode: Policy['mode'],
  copy: boolean,
  canUse: MatrixGate = () => true,
  current = document.listPolicy,
  rules = document.rules ?? [],
  metadata: Metadata = new Map()
) {
  const source = index(copy ? (document.copyFields ?? {}) : {});
  const currentMatrix = current ? buildFieldMatrix(document, current) : null;
  const legacy = current ? undefined : legacyEffects(document, rules, metadata);
  const sensitive = new Set(document.sensitiveFields);
  const maskedDefaults = new Set(document.defaultMaskedRead);
  function initialize(purpose: MatrixPurpose, fields: readonly string[]) {
    const selected: string[] = [];
    const explicit: string[] = [];
    for (const field of fields) {
      const meta = metadata.get(field);
      if (canUse(purpose, field) && !meta?.structural && meta?.bulkEligible !== false) {
        if (source.get(purpose)?.has(field)) selected.push(field);
        continue;
      }
      // An explicit deny also overrides other roles. It must never be translated into abstention.
      const effect = currentMatrix?.effect(field, purpose) ?? legacy?.get(purpose)?.get(field) ?? 'unset';
      if (effect === 'mixed') return null;
      if (mode === 'allow_selected') {
        if (effect === 'deny') return null;
        if (effect === 'allow') selected.push(field);
      } else {
        const needsExplicitGrant = sensitive.has(field) && !(purpose === 'read' && maskedDefaults.has(field));
        if (effect === 'unset' && !needsExplicitGrant) return null;
        if (effect === 'deny') selected.push(field);
        if (effect === 'allow' && needsExplicitGrant) explicit.push(field);
      }
    }
    return { selected: selected.sort(), explicit: explicit.sort() };
  }
  const selections = new Map<MatrixPurpose, ReturnType<typeof initialize>>();
  for (const [purpose, fields] of entries(document.listFields ?? {})) {
    if (purpose !== 'read' && purpose !== 'query' && current?.[purpose] === undefined) {
      if (current || fields.some(field => !canUse(purpose, field))) continue;
    }
    selections.set(purpose, initialize(purpose, fields));
  }
  return selections;
}

export function createModePolicy(
  document: Document,
  mode: Policy['mode'],
  copy = false,
  canUse: MatrixGate = () => true,
  current = document.listPolicy,
  rules = document.rules ?? [],
  metadata: Metadata = new Map()
): Policy | null {
  if (!document.listFields || (copy && (mode !== 'allow_selected' || !document.copyFields))) return null;
  const result: Policy = { mode, read: [], query: [] };
  for (const [purpose, selection] of modeSelections(document, mode, copy, canUse, current, rules, metadata)) {
    if (!selection) return null;
    result[purpose] = selection.selected;
    if (selection.explicit.length) (result.sensitive ??= {})[purpose] = selection.explicit;
  }
  return result;
}
