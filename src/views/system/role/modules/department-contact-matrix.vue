<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { NButton, NInput, NSpace } from 'naive-ui';
import { $t } from '@/locales';
import { useFieldLabel } from '@/hooks/business/field-policy-labels';
import type { MatrixColumn, MatrixGate } from '@/hooks/business/role-field-matrix';
import { departmentFieldMatrix } from './department-field-rules';
import RoleFieldMatrixTable from './role-field-matrix-table.vue';

type Rule = Api.FieldManagement.Rule;
type Choice = Api.FieldManagement.Choice;
const props = withDefaults(
  defineProps<{
    document: Api.FieldManagement.Document;
    object: Api.FieldManagement.Object;
    rules: Rule[];
    disabled: boolean;
    canUse: MatrixGate;
    focusedColumn?: MatrixColumn;
  }>(),
  { focusedColumn: 'read' }
);
const emit = defineEmits<{ change: [rules: Rule[]] }>();
const label = (key: string) => $t(`fieldPolicy.${key.replaceAll('.', '_')}`);
const columnLabel = (column: MatrixColumn) =>
  label(({ read: 'matrixRead', query: 'matrixFilter' } as Partial<Record<MatrixColumn, string>>)[column] ?? column);
const fieldLabel = useFieldLabel(() => props.object.fields);
const search = shallowRef('');
const matrix = computed(() => departmentFieldMatrix(props.object, props.document, props.rules, props.canUse));
const matches = computed(() => {
  const term = search.value.trim().toLowerCase();
  return [...matrix.value.fields.keys()].filter(id => `${id} ${fieldLabel(id)}`.toLowerCase().includes(term));
});
const inactive = computed(() => props.disabled || props.object.objectId !== props.document.objectId);
const hasEditable = computed(() => matrix.value.summary(matches.value, matrix.value.columns) !== 'disabled');
function apply(names: readonly string[], uses: readonly MatrixColumn[], on: boolean, bulk = true) {
  if (inactive.value) return;
  const result = matrix.value.apply(names, uses, on, bulk);
  if (result !== props.rules) emit('change', result);
}
function change(id: string, choice: Choice, event: Event) {
  if (inactive.value || !(event.target instanceof HTMLSelectElement)) return;
  const value = choice.values.find(v => v === (event.target as HTMLSelectElement).value);
  if (!value) return;
  const result = matrix.value.change(id, choice, value);
  if (result !== props.rules) emit('change', result);
}
function accessLabel(choice: Choice) {
  return [choice.access.purpose, choice.access.operation, choice.access.use].filter(Boolean).map(label).join(' · ');
}
</script>

<template>
  <section class="department-fields">
    <p class="hint">{{ label(document.departmentContactDefaults ? 'deptContactsHint' : 'deptFieldRulesHint') }}</p>
    <div class="department-tools">
      <div class="filters">
        <NInput
          v-model:value="search"
          clearable
          size="small"
          :placeholder="label('searchFields')"
          :input-props="{ 'aria-label': label('searchFields') }"
        />
      </div>
      <NSpace class="summary" size="small" align="center">
        <span class="hint">{{ $t('fieldPolicy.matrixMatchCount', { count: matches.length }) }}</span>
        <NButton
          size="small"
          data-batch="on"
          :disabled="inactive || !hasEditable"
          @click="apply(matches, matrix.columns, true)"
        >
          {{ label('matrixSelectAll') }}
        </NButton>
        <NButton
          size="small"
          data-batch="off"
          :disabled="inactive || !hasEditable"
          @click="apply(matches, matrix.columns, false)"
        >
          {{ label('matrixClearAll') }}
        </NButton>
      </NSpace>
    </div>
    <RoleFieldMatrixTable
      :matrix="matrix"
      :visible="matches"
      :matches="matches"
      :is-masked="(_field, column) => column === 'read'"
      :field-label="fieldLabel"
      :column-label="columnLabel"
      :focused-column="focusedColumn"
      :disabled="inactive"
      @change="apply"
    >
      <template v-if="!document.departmentContactDefaults" #editable-cell="{ field, column }">
        <label
          v-for="choice in matrix.choicesFor(field, column)"
          :key="JSON.stringify(choice.access)"
          class="rule-control"
        >
          <small v-if="matrix.choicesFor(field, column).length > 1">{{ accessLabel(choice) }}</small>
          <select
            :value="matrix.valueOf(field, choice)"
            :aria-label="[fieldLabel(field), columnLabel(column), accessLabel(choice)].join(' · ')"
            :disabled="inactive || !matrix.permitted(field, choice)"
            @change="change(field, choice, $event)"
          >
            <option v-for="item in choice.values" :key="item" :value="item">{{ label(item) }}</option>
          </select>
        </label>
      </template>
    </RoleFieldMatrixTable>
  </section>
</template>

<style scoped>
.department-fields {
  min-width: 0;
  display: grid;
  gap: 10px;
}
.hint,
.rule-control small {
  margin: 0;
  color: var(--n-text-color-3);
  font-size: 13px;
}
.department-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.filters .n-input {
  width: min(150px, 100%);
}
.rule-control {
  display: grid;
  gap: 6px;
}
.rule-control + .rule-control {
  margin-top: 4px;
}
</style>
