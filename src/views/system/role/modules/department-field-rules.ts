import { selectionUse } from '@/hooks/business/field-policy-rules';
import type { MatrixGate } from '@/hooks/business/role-field-matrix';
import { fieldChoiceMatrix } from './field-choice-matrix';

export function departmentFieldMatrix(
  object: Api.FieldManagement.Object,
  doc: Api.FieldManagement.Document,
  rules: Api.FieldManagement.Rule[],
  canUse: MatrixGate
) {
  const contacts = Boolean(doc.departmentContactDefaults);
  return fieldChoiceMatrix(
    object.fields,
    rules,
    (field, choice) => {
      const { operation, purpose, use } = choice.access;
      if (operation !== 'read' && operation !== 'create' && operation !== 'update') return false;
      return Boolean(
        doc.ruleFields?.[operation]?.includes(field.fieldId) &&
        purpose === `management.${operation}` &&
        !use &&
        choice.values.includes('deny') &&
        (!contacts ||
          (choice.values.includes(operation === 'read' ? 'masked' : 'allow') && (operation !== 'read' || field.maskId)))
      );
    },
    (id, choice) => canUse(selectionUse(choice.access), id)
  );
}
