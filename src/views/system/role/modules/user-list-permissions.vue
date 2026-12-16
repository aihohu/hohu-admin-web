<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { NButton, NCheckbox, NInput, NPagination, NSpace } from 'naive-ui';
import { $t } from '@/locales';
import { useFieldLabel } from '@/hooks/business/field-policy-labels';
import { matrixDeliveryIsMasked, ruleKey, ruleValue, selectionUse } from '@/hooks/business/field-policy-rules';
import {
  buildFieldMatrix,
  createModePolicy,
  independentRuleFields,
  modeSelections
} from '@/hooks/business/role-field-matrix';
import type { MatrixColumn } from '@/hooks/business/role-field-matrix';
import FieldModeDialog from './field-mode-dialog.vue';
import RoleFieldMatrixTable from './role-field-matrix-table.vue';
import { fieldChoiceMatrix } from './field-choice-matrix';

type Policy = Api.FieldManagement.ListPolicy;
type Purpose = keyof Api.FieldManagement.FieldSelections;
const props = defineProps<{
  fields?: Api.FieldManagement.Field[];
  document: Api.FieldManagement.Document;
  policy: Policy | null;
  rules?: Api.FieldManagement.Rule[];
  disabled: boolean;
  canUse?: (purpose: Purpose, field: string) => boolean;
}>();
const emit = defineEmits<{ change: [policy: Policy]; rules: [rules: Api.FieldManagement.Rule[]] }>();
const purpose = defineModel<Purpose>('purpose', { default: 'read' });
const label = (key: string) => $t(`fieldPolicy.${key}`);
const columnLabel = (column: MatrixColumn) =>
  label(({ read: 'matrixRead', query: 'matrixFilter' } as Partial<Record<MatrixColumn, string>>)[column] ?? column);
const fieldLabel = useFieldLabel(() => props.fields);
const switching = shallowRef<Policy['mode'] | null>(null);
const adopting = shallowRef<MatrixColumn | null>(null);
const inactive = computed(() => props.disabled || switching.value !== null || adopting.value !== null);
const onlySelected = shallowRef(false);
const search = shallowRef('');
const searchBox = ref<InstanceType<typeof NInput>>();
const page = shallowRef(1);
const pageSize = 50;
const metadata = computed(() => new Map(props.fields?.map(field => [field.fieldId, field])));
function bulkEligible(name: string) {
  const field = metadata.value.get(name);
  return !field?.structural && field?.bulkEligible !== false;
}
const independent = computed(() => independentRuleFields(props.document, props.rules));
const roleRules = computed(() => props.rules ?? props.document.rules ?? []);
const accessKeys = computed(() => new Set(props.document.listAccesses?.map(ruleKey)));
function maskCeiling(field: string, access: Api.FieldManagement.Access) {
  const op = access.operation;
  return (op === 'read' || op === 'export') && isMasked(field, op);
}
const choiceFields = computed(() =>
  (props.fields ?? []).map(field => ({
    ...field,
    choices: (field.choices ?? []).map(choice =>
      maskCeiling(field.fieldId, choice.access)
        ? { ...choice, values: choice.values.filter(value => value !== 'plain') }
        : choice
    )
  }))
);
const choices = computed(() =>
  fieldChoiceMatrix(
    choiceFields.value,
    roleRules.value,
    (field, choice) =>
      props.policy?.[selectionUse(choice.access)] === undefined &&
      accessKeys.value.has(ruleKey({ fieldId: field.fieldId, access: choice.access })),
    (id, choice) => props.canUse?.(selectionUse(choice.access), id) ?? true
  )
);
const modeMatrix = computed(() =>
  buildFieldMatrix(props.document, props.policy, props.canUse, bulkEligible, independent.value)
);
const matrix = computed(() => ({
  ...modeMatrix.value,
  summary(names: readonly string[], columns: readonly MatrixColumn[]) {
    const a = modeMatrix.value.summary(names, columns);
    const b = choices.value.summary(names, columns);
    return a === 'disabled' ? b : b === 'disabled' || a === b ? a : 'mixed';
  }
}));
const rawValues = computed(() => {
  const result = new Map<string, Set<Api.FieldManagement.ChoiceValue>>();
  for (const rule of roleRules.value) {
    if (!accessKeys.value.has(ruleKey(rule))) continue;
    const use = selectionUse(rule.access);
    if (props.policy?.[use] !== undefined) continue;
    const key = JSON.stringify([rule.fieldId, toColumn(use)]);
    const values = result.get(key) ?? new Set();
    const value = ruleValue([rule], rule.fieldId, rule.access);
    values.add(value === 'plain' && maskCeiling(rule.fieldId, rule.access) ? 'masked' : value);
    result.set(key, values);
  }
  return result;
});
function rawLabel(field: string, column: MatrixColumn) {
  const values = rawValues.value.get(JSON.stringify([field, column]));
  return values ? [...values].map(label).join(' / ') : label('fieldChoiceUnset');
}
function choiceLabel(choice: Api.FieldManagement.Choice) {
  return [choice.access.purpose, choice.access.operation, choice.access.use]
    .filter(Boolean)
    .map(key => label(key.replaceAll('.', '_')))
    .join(' · ');
}
function displayedValue(field: string, choice: Api.FieldManagement.Choice) {
  const value = choices.value.valueOf(field, choice);
  return value === 'plain' && maskCeiling(field, choice.access) ? 'masked' : value;
}
function choiceSummary(field: string, column: MatrixColumn) {
  const values = new Set(choices.value.choicesFor(field, column).map(choice => displayedValue(field, choice)));
  const [value] = values;
  return values.size === 1 ? label(value === 'unset' ? 'fieldChoiceUnset' : value) : label('matrixMixed');
}
function changeRule(field: string, choice: Api.FieldManagement.Choice, event: Event) {
  if (inactive.value || !(event.target instanceof HTMLSelectElement)) return;
  const value = event.target.value as Api.FieldManagement.ChoiceValue;
  const next = choices.value.change(field, choice, value);
  if (next !== roleRules.value) emit('rules', next);
}
const focusedColumn = computed(() => (purpose.value.startsWith('import') ? 'import' : (purpose.value as MatrixColumn)));
const restricted = computed(() => props.policy?.mode === 'restrict_selected');
const selectedFields = computed(
  () =>
    new Set(
      matrix.value.fields.filter(
        field =>
          matrix.value.hasSelection(field) ||
          matrix.value.columns.some(column =>
            choices.value.choicesFor(field, column).some(choice => {
              const value = choices.value.valueOf(field, choice);
              return value !== 'unset' && (restricted.value || value !== 'deny');
            })
          )
      )
    )
);
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return (matrix.value?.fields ?? []).filter(
    field =>
      (!onlySelected.value || selectedFields.value.has(field)) &&
      (!keyword || field.toLowerCase().includes(keyword) || fieldLabel(field).toLowerCase().includes(keyword))
  );
});
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const visibleFields = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const hasEditable = computed(
  () => matrix.value && matrix.value.summary(filtered.value, matrix.value.columns) !== 'disabled'
);
function isMasked(field: string, column: MatrixColumn) {
  return (
    (column === 'read' || column === 'export') &&
    matrixDeliveryIsMasked(props.document, field, column, metadata.value.get(field))
  );
}
function fixedLabel(field: string, column: MatrixColumn) {
  const relation =
    (column === 'create' || column === 'update') &&
    (props.document.listFields?.importRelations?.includes(field) ||
      metadata.value
        .get(field)
        ?.choices?.some(({ access }) => access.operation === 'replace' && access.purpose === 'management.relations'));
  return relation ? $t('fieldPolicy.matrixRelationOwner', { field: fieldLabel(field) }) : label('matrixUnsupported');
}
const declared = computed(() => Object.keys(props.document.listFields ?? {}) as Purpose[]);
const adoptionPlans = computed(() =>
  props.policy
    ? modeSelections(props.document, props.policy.mode, false, props.canUse, null, props.rules, metadata.value)
    : null
);
const unadopted = computed(() =>
  declared.value.filter(
    key =>
      props.policy?.[key] === undefined &&
      Boolean(props.document.listFields?.[key]?.length) &&
      Boolean(adoptionPlans.value?.get(key))
  )
);
function toColumn(key: Purpose): MatrixColumn {
  return key.startsWith('import') ? 'import' : (key as MatrixColumn);
}
const setupColumns = computed(() => [...new Set(unadopted.value.map(toColumn))]);

function prepareMode(copy: boolean) {
  return switching.value
    ? createModePolicy(props.document, switching.value, copy, props.canUse, props.policy, props.rules, metadata.value)
    : null;
}
const startPolicy = computed(() => prepareMode(false));
const copyPolicy = computed(() => prepareMode(true));
const switchPurposes = computed(() => {
  const next = startPolicy.value ?? copyPolicy.value;
  return declared.value.filter(key => next?.[key] !== undefined);
});
function ruleImpact(keys: Purpose[]) {
  const groups = new Map<MatrixColumn, Set<string>>();
  for (const key of keys) {
    if (props.policy?.[key] !== undefined) continue;
    for (const name of independent.value.get(key) ?? []) {
      if (props.canUse && !props.canUse(key, name)) continue;
      const column = toColumn(key);
      const names = groups.get(column) ?? new Set<string>();
      names.add(name);
      groups.set(column, names);
    }
  }
  return [...groups].map(([column, fields]) => ({ column, fields: [...fields].map(fieldLabel) }));
}
function keysFor(column: MatrixColumn) {
  return unadopted.value.filter(key => toColumn(key) === column);
}
const impact = computed(() =>
  ruleImpact(switching.value ? switchPurposes.value : adopting.value ? keysFor(adopting.value) : [])
);
function choose(copy: boolean) {
  if (props.disabled) return;
  const next = copy ? copyPolicy.value : startPolicy.value;
  if (!next) return;
  emit('change', next);
  switching.value = null;
}
function chooseMode(mode: Policy['mode']) {
  if (!props.disabled && props.policy?.mode !== mode) {
    adopting.value = null;
    switching.value = mode;
  }
}
function closeModeDialog() {
  switching.value = null;
  adopting.value = null;
}
const dialogMode = computed(() => switching.value ?? (adopting.value ? props.policy?.mode : null));
const dialogColumns = computed(() =>
  adopting.value ? setupColumns.value : [...new Set(switchPurposes.value.map(toColumn))]
);
watch(setupColumns, columns => {
  if (adopting.value && !columns.includes(adopting.value)) closeModeDialog();
});
function adopt(column: MatrixColumn) {
  if (props.disabled || switching.value || !props.policy) return;
  const keys = keysFor(column);
  if (!keys.length) return;
  const next = { ...props.policy };
  for (const key of keys) {
    const selection = adoptionPlans.value?.get(key);
    if (!selection) return;
    next[key] = selection.selected;
    if (selection.explicit.length) {
      next.sensitive = { ...next.sensitive, [key]: selection.explicit };
    }
  }
  adopting.value = null;
  emit('change', next);
}
async function apply(fields: readonly string[], columns: readonly MatrixColumn[], checked: boolean, bulk = true) {
  if (inactive.value || !matrix.value) return;
  const origin = document.activeElement;
  const next = matrix.value.apply(fields, columns, checked, bulk);
  const nextRules = bulk ? choices.value.apply(fields, columns, checked, true) : roleRules.value;
  if (nextRules !== roleRules.value) emit('rules', nextRules);
  if (next && next !== props.policy) emit('change', next);
  await nextTick();
  if (origin && !origin.isConnected) searchBox.value?.focus();
}
watch([() => props.document, () => props.policy, () => props.rules, () => props.disabled], closeModeDialog);
watch([search, onlySelected], () => {
  page.value = 1;
});
watch(pages, count => {
  page.value = Math.min(page.value, count);
});
watch([() => props.document.role.roleId, () => props.document.objectId, () => props.policy?.mode], () => {
  page.value = 1;
  switching.value = null;
  onlySelected.value = false;
  search.value = '';
});
</script>

<template>
  <section class="field-editor">
    <div class="mode-tools">
      <h3>{{ label('modeHeading') }}</h3>
      <NSpace size="small" class="mode-options">
        <NButton
          v-for="mode in ['restrict_selected', 'allow_selected'] as const"
          :key="mode"
          size="small"
          :type="policy?.mode === mode ? 'primary' : 'default'"
          :aria-pressed="policy?.mode === mode"
          aria-haspopup="dialog"
          :secondary="policy?.mode === mode"
          :disabled="disabled"
          @click="chooseMode(mode)"
        >
          {{ label(mode) }}
        </NButton>
      </NSpace>
      <NButton
        v-if="policy && setupColumns.length"
        data-open-adopt
        class="apply-mode"
        text
        type="primary"
        size="small"
        aria-haspopup="dialog"
        :disabled="inactive"
        @click="adopting = setupColumns[0]"
      >
        {{ label('applyByColumn') }}
      </NButton>
    </div>
    <p v-if="!policy && ruleImpact(declared).length" class="hint">{{ label('existingRulesHint') }}</p>
    <FieldModeDialog
      v-if="dialogMode"
      :mode="dialogMode"
      :column="adopting"
      :columns="dialogColumns"
      :column-label="columnLabel"
      :impact="impact"
      :direct="!!document.saveEffective"
      :can-start="!disabled && (adopting ? keysFor(adopting).length > 0 : !!startPolicy)"
      :can-copy="!disabled && !!copyPolicy"
      :show-warning="!startPolicy || (switching === 'allow_selected' && !!document.copyFields && !copyPolicy)"
      @select="adopting = $event"
      @cancel="closeModeDialog"
      @confirm="adopting ? adopt(adopting) : choose($event)"
    />
    <template v-if="policy || document.listAccesses?.length">
      <p v-if="policy" class="hint">{{ label(restricted ? 'matrixModeFollowHint' : 'matrixModeAllowHint') }}</p>
      <div class="matrix-tools">
        <div class="filters">
          <NInput
            ref="searchBox"
            v-model:value="search"
            clearable
            size="small"
            :placeholder="label('searchFields')"
            :input-props="{ 'aria-label': label('searchFields') }"
          />
          <NCheckbox v-model:checked="onlySelected">
            {{ label(restricted ? 'matrixExceptionsOnly' : 'matrixSelectedOnly') }}
          </NCheckbox>
        </div>
        <div class="summary">
          <strong>
            {{
              $t(restricted ? 'fieldPolicy.matrixExceptionCount' : 'fieldPolicy.matrixSelectedCount', {
                count: selectedFields.size,
                total: matrix.fields.length
              })
            }}
          </strong>
          <NSpace size="small" align="center">
            <span v-if="search || onlySelected" class="hint">
              {{ $t('fieldPolicy.matrixMatchCount', { count: filtered.length }) }}
            </span>
            <NButton
              size="small"
              data-batch="on"
              :disabled="inactive || !hasEditable"
              @click="apply(filtered, matrix.columns, true)"
            >
              {{ label('matrixSelectAll') }}
            </NButton>
            <NButton
              size="small"
              data-batch="off"
              :disabled="inactive || !hasEditable"
              @click="apply(filtered, matrix.columns, false)"
            >
              {{ label('matrixClearAll') }}
            </NButton>
          </NSpace>
        </div>
      </div>
      <RoleFieldMatrixTable
        :matrix="matrix"
        :visible="visibleFields"
        :matches="filtered"
        :is-masked="isMasked"
        :has-choices="
          (field, column) =>
            choices.choicesFor(field, column).length > 0 &&
            !metadata.get(field)?.structural &&
            choices.cell(field, column) !== 'unavailable'
        "
        :rule-label="rawLabel"
        :fixed-label="fixedLabel"
        :field-label="fieldLabel"
        :column-label="columnLabel"
        :focused-column="focusedColumn"
        :disabled="inactive"
        @change="apply"
      >
        <template #choices="{ field, column, withMode }">
          <component :is="choices.choicesFor(field, column).length > 1 || withMode ? 'details' : 'div'">
            <summary v-if="choices.choicesFor(field, column).length > 1 || withMode">
              {{ choiceSummary(field, column) }} · {{ label('fieldUseDetails') }}
            </summary>
            <label
              v-for="choice in choices.choicesFor(field, column)"
              :key="ruleKey({ fieldId: field, access: choice.access })"
              class="rule-choice"
            >
              <small v-if="choices.choicesFor(field, column).length > 1 || withMode">{{ choiceLabel(choice) }}</small>
              <select
                :value="displayedValue(field, choice)"
                :aria-label="[fieldLabel(field), columnLabel(column), choiceLabel(choice)].join(' · ')"
                :disabled="inactive || !choices.permitted(field, choice)"
                @change="changeRule(field, choice, $event)"
              >
                <option
                  v-if="displayedValue(field, choice) === 'masked' && !choice.values.includes('masked')"
                  value="masked"
                  disabled
                >
                  {{ label('masked') }}
                </option>
                <option v-for="v in choice.values" :key="v" :value="v">
                  {{ label(v === 'unset' ? 'fieldChoiceUnset' : v) }}
                </option>
              </select>
            </label>
          </component>
        </template>
      </RoleFieldMatrixTable>
      <p v-if="document.objectId === 'system.user' && matrix.columns.includes('export')" class="hint">
        {{ label('exportScopeHint') }}
      </p>
      <NPagination v-if="pages > 1" v-model:page="page" :page-count="pages" size="small" />
    </template>
  </section>
</template>

<style scoped>
.field-editor {
  min-width: 0;
  display: grid;
  gap: 10px;
}
.field-editor h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.field-editor p {
  margin: 0;
}
.hint {
  color: var(--n-text-color-3);
  font-size: 13px;
}
.rule-choice {
  display: grid;
  gap: 4px;
  margin-block: 2px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.mode-tools,
.matrix-tools,
.filters,
.summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.filters .n-input {
  width: min(150px, 100%);
}
.matrix-tools {
  justify-content: space-between;
}
.apply-mode {
  margin-inline-start: auto;
}
.summary strong {
  font-size: 13px;
  font-weight: 500;
}
@container role-page (max-width: 580px) {
  .mode-options {
    order: 1;
    flex-basis: 100%;
  }
  .filters {
    flex: auto;
  }
  .filters .n-input {
    flex: 1 1 112px;
  }
  .summary {
    flex: auto;
    justify-content: space-between;
  }
}
</style>
