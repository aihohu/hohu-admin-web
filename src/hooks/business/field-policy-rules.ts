/** Pure editing helpers. Backend catalog/owner remains the authority. */
type Rule = Api.FieldManagement.Rule;
type Field = Api.FieldManagement.Field;
type Access = Api.FieldManagement.Access;
type Value = Api.FieldManagement.ChoiceValue;
export type PolicyUse =
  | 'read'
  | 'query'
  | 'create'
  | 'update'
  | 'importCreate'
  | 'importUpdate'
  | 'importMatch'
  | 'export';

export function accessUse(access: Access): PolicyUse {
  if (access.purpose === 'import') {
    if (access.operation === 'create') return 'importCreate';
    if (['update', 'replace'].includes(access.operation)) return 'importUpdate';
    return 'importMatch';
  }
  if (access.operation === 'export') return 'export';
  if (access.operation === 'read') return 'read';
  if (access.operation === 'create') return 'create';
  if (['update', 'replace'].includes(access.operation)) return 'update';
  return 'query';
}

export function selectionUse(access: Access): keyof Api.FieldManagement.FieldSelections {
  return access.purpose === 'import' && access.operation === 'replace' ? 'importRelations' : accessUse(access);
}

export function ruleKey(rule: { fieldId: string; access: Access }): string {
  return JSON.stringify([rule.fieldId, rule.access.operation, rule.access.purpose, rule.access.use]);
}

/** Delivery level once this purpose is managed by the object mode. */
export function matrixDeliveryIsMasked(
  document: Api.FieldManagement.Document,
  fieldId: string,
  purpose: 'read' | 'export',
  field?: Field
) {
  if (document.maskedFields?.[purpose]?.includes(fieldId)) return true;
  if (field?.readCap === 'masked' || (purpose === 'read' && document.defaultMaskedRead?.includes(fieldId))) return true;
  const accessPurpose = purpose === 'read' ? 'management.read' : 'export';
  const choices = field?.choices?.filter(
    choice => choice.access.operation === purpose && choice.access.purpose === accessPurpose
  );
  return Boolean(
    choices?.length && choices.every(choice => choice.values.includes('masked') && !choice.values.includes('plain'))
  );
}

export function fingerprint(rules: readonly Rule[]) {
  return JSON.stringify(
    [...rules]
      .sort((a, b) => ruleKey(a).localeCompare(ruleKey(b)))
      .map(rule => [ruleKey(rule), rule.effect, rule.level, rule.maskId])
  );
}

export function ruleValue(rules: readonly Rule[], fieldId: string, access: Access): Value {
  const rule = rules.find(r => ruleKey(r) === ruleKey({ fieldId, access }));
  if (!rule) return 'unset';
  if (rule.effect === 'deny') return 'deny';
  return ['read', 'export'].includes(access.operation) ? rule.level : 'allow';
}

export function setRule(rules: readonly Rule[], field: Field, access: Access, value: Value): Rule[] {
  const key = ruleKey({ fieldId: field.fieldId, access });
  const choice = field.choices.find(c => ruleKey({ fieldId: field.fieldId, access: c.access }) === key);
  if (field.structural || !choice?.values.includes(value)) return [...rules];
  const result = rules.filter(r => ruleKey(r) !== key);
  if (value !== 'unset')
    result.push({
      fieldId: field.fieldId,
      access: { ...access },
      effect: value === 'deny' ? 'deny' : 'allow',
      level: value === 'masked' ? 'masked' : 'plain',
      maskId: value === 'masked' ? field.maskId : null
    });
  return result;
}
