import { ruleKey, ruleValue, selectionUse, setRule } from '@/hooks/business/field-policy-rules';
import { summarizeFieldCells } from '@/hooks/business/role-field-matrix';
import type { MatrixColumn, MatrixState } from '@/hooks/business/role-field-matrix';

type Choice = Api.FieldManagement.Choice;
type Field = Api.FieldManagement.Field;
type Rule = Api.FieldManagement.Rule;
type Value = Api.FieldManagement.ChoiceValue;
const order: MatrixColumn[] = ['read', 'query', 'create', 'update', 'import', 'export'];

function columnOf(choice: Choice): MatrixColumn {
  return choice.access.purpose === 'import' ? 'import' : (selectionUse(choice.access) as MatrixColumn);
}

export function fieldChoiceMatrix(
  catalog: Field[],
  rules: Rule[],
  include: (field: Field, choice: Choice) => boolean,
  permitted: (id: string, choice: Choice) => boolean
) {
  const fields = new Map<string, Field>();
  const pairs = new Map<string, Map<MatrixColumn, Choice[]>>();
  const columns = new Set<MatrixColumn>();
  for (const field of catalog) {
    const choices = new Map<MatrixColumn, Choice[]>();
    for (const choice of field.choices ?? []) {
      if (!include(field, choice)) continue;
      const column = columnOf(choice);
      columns.add(column);
      const options = choices.get(column) ?? [];
      options.push(choice);
      choices.set(column, options);
    }
    if (!choices.size) continue;
    fields.set(field.fieldId, field);
    pairs.set(field.fieldId, choices);
  }
  const choicesFor = (id: string, column: MatrixColumn) => pairs.get(id)?.get(column) ?? [];
  const current = new Map(rules.map(rule => [ruleKey(rule), rule]));
  function valueOf(id: string, choice: Choice): Value {
    const rule = current.get(ruleKey({ fieldId: id, access: choice.access }));
    return rule ? ruleValue([rule], id, choice.access) : 'unset';
  }
  function cell(id: string, column: MatrixColumn): MatrixState {
    const options = choicesFor(id, column);
    if (!options.length || fields.get(id)?.structural) return 'unsupported';
    const available = options.filter(c => permitted(id, c));
    if (!available.length) return 'unavailable';
    const granted = available.filter(c => !['unset', 'deny'].includes(valueOf(id, c)));
    return granted.length === available.length ? 'on' : granted.length ? 'mixed' : 'off';
  }
  function summary(names: readonly string[], uses: readonly MatrixColumn[]) {
    return summarizeFieldCells(
      names.filter(id => fields.get(id)?.bulkEligible),
      uses,
      cell
    );
  }
  function change(id: string, choice: Choice, value: Value) {
    const field = fields.get(id);
    if (!field || !permitted(id, choice) || valueOf(id, choice) === value || !choice.values.includes(value))
      return rules;
    return setRule(rules, field, choice.access, value);
  }
  function apply(names: readonly string[], uses: readonly MatrixColumn[], on: boolean, bulk: boolean) {
    let result = rules;
    for (const id of names) {
      const field = fields.get(id);
      if (!field || field.structural || (bulk && !field.bulkEligible)) continue;
      for (const column of uses) {
        for (const choice of choicesFor(id, column)) {
          if (!permitted(id, choice)) continue;
          const wasOn = !['deny', 'unset'].includes(valueOf(id, choice));
          if (on === wasOn) continue;
          const options: Value[] = on ? ['masked', 'plain', 'allow'] : ['deny'];
          const value = options.find(v => choice.values.includes(v));
          if (value) result = setRule(result, field, choice.access, value);
        }
      }
    }
    return result;
  }
  return {
    fields,
    columns: order.filter(c => columns.has(c)),
    choicesFor,
    valueOf,
    permitted,
    cell,
    summary,
    change,
    apply
  };
}
