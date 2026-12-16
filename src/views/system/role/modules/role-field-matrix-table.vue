<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NButton, useThemeVars } from 'naive-ui';
import { $t } from '@/locales';
import type { buildFieldMatrix, MatrixColumn, MatrixState } from '@/hooks/business/role-field-matrix';

import { fieldMenuHintsKey } from './field-menu-hints';

type Matrix = Pick<ReturnType<typeof buildFieldMatrix>, 'columns' | 'cell' | 'summary'>;
const props = defineProps<{
  matrix: Matrix;
  visible: string[];
  matches: string[];
  isMasked: (field: string, column: MatrixColumn) => boolean;
  fixedLabel?: (field: string, column: MatrixColumn) => string;
  ruleLabel?: (field: string, column: MatrixColumn) => string;
  hasChoices?: (field: string, column: MatrixColumn) => boolean;
  fieldLabel: (field: string) => string;
  columnLabel: (column: MatrixColumn) => string;
  focusedColumn: MatrixColumn;
  disabled: boolean;
}>();
const emit = defineEmits<{
  change: [fields: readonly string[], columns: readonly MatrixColumn[], on: boolean, bulk: boolean];
}>();
const theme = useThemeVars();
const menuHint = inject(fieldMenuHintsKey, () => undefined);
const viewport = ref<HTMLElement>();
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
let stopTracking: (() => void) | undefined;
function scrollColumns(direction: number) {
  const el = viewport.value;
  if (el) el.scrollBy({ left: direction * Math.max(80, el.clientWidth - (el.querySelector('th')?.offsetWidth ?? 0)) });
}
onMounted(() => {
  const el = viewport.value;
  const page = el?.closest<HTMLElement>('.permission-page');
  const table = el?.querySelector('table');
  if (!el || !page || !table) return;
  const menu = page.querySelector<HTMLElement>('.menu-card');
  let frame = 0;
  function measure() {
    frame = 0;
    if (!el || !page || !table) return;
    const inset = menu && getComputedStyle(menu).position === 'sticky' ? menu.offsetHeight : 0;
    // A bounded desktop table already has a native sticky header.
    const offset =
      el.scrollHeight > el.clientHeight + 1
        ? 0
        : page.getBoundingClientRect().top + inset - table.getBoundingClientRect().top;
    const end = table.offsetHeight - (table.tHead?.offsetHeight ?? 0);
    el.style.setProperty('--header-offset', Math.max(0, Math.min(offset, end)) + 'px');
    canScrollLeft.value = el.scrollLeft > 1;
    canScrollRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure);
  }
  measure();
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
  for (const node of [page, table, el, menu, el.closest('.field-card')]) if (node) observer?.observe(node);
  page.addEventListener('scroll', schedule, { passive: true });
  el.addEventListener('scroll', schedule, { passive: true });
  stopTracking = () => {
    observer?.disconnect();
    cancelAnimationFrame(frame);
    page.removeEventListener('scroll', schedule);
    el.removeEventListener('scroll', schedule);
  };
});
onBeforeUnmount(() => stopTracking?.());
const label = (key: string) => $t(`fieldPolicy.${key}`);
const headings = computed(() =>
  props.matrix.columns.map(column => ({
    column,
    name: props.columnLabel(column),
    menuHint: menuHint(column),
    state: props.matrix.summary(props.matches, [column])
  }))
);
const rows = computed(() =>
  props.visible.map(field => ({
    field,
    name: props.fieldLabel(field),
    state: props.matrix.summary([field], props.matrix.columns),
    cells: props.matrix.columns.map(column => ({
      column,
      state: props.matrix.cell(field, column),
      menuHint: menuHint(column, field),
      hasChoices: props.hasChoices?.(field, column),
      masked: props.isMasked(field, column),
      fixedLabel: props.fixedLabel?.(field, column) ?? label('matrixUnsupported')
    }))
  }))
);
const lockedLabels = {
  unsupported: 'matrixUnsupported',
  legacy: 'fieldChoiceUnset',
  unconfigured: 'purposeNotConfigured',
  unavailable: 'matrixNoFunction',
  blockedRead: 'matrixExportRequiresRead'
} as const;
function editable(state: MatrixState) {
  return state === 'on' || state === 'off' || state === 'mixed';
}
function stateLabel(column: MatrixColumn, state: MatrixState) {
  if (
    state === 'unsupported' ||
    state === 'legacy' ||
    state === 'unconfigured' ||
    state === 'unavailable' ||
    state === 'blockedRead'
  )
    return label(lockedLabels[state]);
  if (state === 'mixed') return label('matrixMixed');
  if (column === 'read') return label(state === 'on' ? 'plain' : 'hidden');
  if (column === 'export' && state === 'off') return label('matrixNoExport');
  return label(state === 'on' ? 'allow' : 'matrixExcluded');
}
function lockedCellLabel(field: string, column: MatrixColumn, state: MatrixState, hint: ReturnType<typeof menuHint>) {
  if (state === 'legacy' && props.ruleLabel) return props.ruleLabel(field, column);
  if (state !== 'unavailable' || !hint) return stateLabel(column, state);
  if (hint === 'menuGrantPending') return label('menuNotSaved');
  if (hint === 'menuNeedsUserImport') return label('matrixNoFunction');
  return label(hint);
}
function toggle(names: readonly string[], cols: readonly MatrixColumn[], event: Event, bulk = true) {
  if (props.disabled) return;
  const input = event.target;
  if (input instanceof HTMLInputElement) emit('change', names, cols, input.checked, bulk);
  if (input instanceof HTMLSelectElement) emit('change', names, cols, input.value === 'on', bulk);
}
async function revealColumn() {
  await nextTick();
  const scroller = viewport.value;
  const header = scroller?.querySelector<HTMLElement>('[data-focused="true"]');
  if (!scroller || !header) return;
  const sticky = scroller.querySelector('thead th')?.getBoundingClientRect().width ?? 0;
  const bounds = scroller.getBoundingClientRect();
  const rect = header.getBoundingClientRect();
  if (rect.right > bounds.right) scroller.scrollLeft += rect.right - bounds.right;
  else if (rect.left < bounds.left + sticky) scroller.scrollLeft -= bounds.left + sticky - rect.left;
}
watch([() => props.focusedColumn, () => props.matrix.columns.join(',')], revealColumn, { immediate: true });
</script>

<template>
  <div v-if="canScrollLeft || canScrollRight" class="horizontal-tools">
    <NButton
      size="tiny"
      :aria-label="label('scrollLeft')"
      :title="label('scrollLeft')"
      :disabled="!canScrollLeft"
      @click="scrollColumns(-1)"
    >
      ←
    </NButton>
    <NButton
      size="tiny"
      :aria-label="label('scrollRight')"
      :title="label('scrollRight')"
      :disabled="!canScrollRight"
      @click="scrollColumns(1)"
    >
      →
    </NButton>
  </div>
  <div ref="viewport" class="matrix-viewport" role="region" :aria-label="label('title')" tabindex="0">
    <table :style="{ '--column-count': headings.length }">
      <thead>
        <tr>
          <th scope="col">
            <div class="field-heading">
              <span>{{ label('field') }}</span>
              <small>{{ label('matrixRow') }}</small>
            </div>
          </th>
          <th v-for="head in headings" :key="head.column" scope="col" :data-focused="focusedColumn === head.column">
            <label class="toggle">
              <input
                type="checkbox"
                :data-column="head.column"
                :checked="head.state === 'on'"
                :indeterminate="head.state === 'mixed'"
                :aria-label="$t('fieldPolicy.matrixColumnToggle', { purpose: head.name })"
                :disabled="disabled || head.state === 'disabled'"
                @change="toggle(matches, [head.column], $event)"
              />
              {{ head.name }}
            </label>
            <small v-if="head.menuHint" data-menu-status>{{ label(head.menuHint) }}</small>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.field">
          <th scope="row">
            <label class="field-heading">
              <span>{{ row.name }}</span>
              <input
                type="checkbox"
                :data-row="row.field"
                :aria-label="$t('fieldPolicy.matrixRowToggle', { field: row.name })"
                :checked="row.state === 'on'"
                :indeterminate="row.state === 'mixed'"
                :disabled="disabled || row.state === 'disabled'"
                @change="toggle([row.field], matrix.columns, $event)"
              />
            </label>
          </th>
          <td v-for="cell in row.cells" :key="cell.column" :data-field="row.field" :data-purpose="cell.column">
            <span
              v-if="cell.state === 'unsupported'"
              class="cell-note"
              :aria-label="cell.fixedLabel"
              role="img"
              :title="cell.fixedLabel"
            >
              —
            </span>
            <span v-else-if="!editable(cell.state) && !cell.hasChoices" class="cell-note">
              {{ lockedCellLabel(row.field, cell.column, cell.state, cell.menuHint) }}
            </span>
            <slot
              v-else-if="editable(cell.state) && $slots['editable-cell']"
              name="editable-cell"
              :field="row.field"
              :column="cell.column"
            />
            <select
              v-else-if="editable(cell.state) && cell.masked"
              :value="cell.state"
              :aria-label="row.name + ' · ' + columnLabel(cell.column)"
              :disabled="disabled"
              @change="toggle([row.field], [cell.column], $event, false)"
            >
              <option value="on">{{ label('masked') }}</option>
              <option value="off">{{ label(cell.column === 'read' ? 'hidden' : 'matrixNoExport') }}</option>
            </select>
            <label v-else-if="editable(cell.state)" class="toggle">
              <input
                type="checkbox"
                :checked="cell.state === 'on'"
                :indeterminate="cell.state === 'mixed'"
                :disabled="disabled"
                :aria-label="row.name + ' · ' + columnLabel(cell.column)"
                @change="toggle([row.field], [cell.column], $event, false)"
              />
              {{ stateLabel(cell.column, cell.state) }}
            </label>
            <slot
              v-if="cell.hasChoices"
              name="choices"
              :field="row.field"
              :column="cell.column"
              :with-mode="editable(cell.state)"
            />
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="headings.length + 1" class="cell-note">{{ label('noMatchingFields') }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.matrix-viewport {
  min-width: 0;
  max-width: 100%;
  container-type: inline-size;
  overflow-x: auto;
  border: 1px solid v-bind('theme.borderColor');
  border-radius: v-bind('theme.borderRadius');
}
.horizontal-tools {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.matrix-viewport :focus-visible {
  scroll-margin-block: 64px;
}
table {
  --field-width: clamp(136px, 19cqi, 200px);
  --action-width: 94px;

  width: 100%;
  min-width: calc(var(--field-width) + var(--column-count) * var(--action-width));
  table-layout: fixed;
  border-spacing: 0;
  text-align: start;
}
th,
td {
  padding: 6px 8px;
  overflow-wrap: anywhere;
  border-bottom: 1px solid v-bind('theme.dividerColor');
}
thead th {
  position: sticky;
  top: 0;
  transform: translateY(var(--header-offset, 0px));
  z-index: 2;
  background: v-bind('theme.tableHeaderColor');
  font-weight: 600;
  text-align: start;
}
thead th:first-child {
  left: 0;
  width: var(--field-width);
  box-sizing: border-box;
  z-index: 3;
}
th:first-child {
  border-inline-end: 1px solid v-bind('theme.dividerColor');
}
tbody th {
  text-align: start;
  position: sticky;
  left: 0;
  z-index: 1;
  background: v-bind('theme.cardColor');
  font-weight: 500;
}
tbody tr:last-child :is(td, th) {
  border-bottom: 0;
}
.field-heading,
.toggle {
  display: flex;
  align-items: center;
  min-height: 28px;
  gap: 6px;
}
.field-heading {
  justify-content: space-between;
  gap: 8px;
}
.field-heading small {
  flex-shrink: 0;
}
.toggle {
  white-space: nowrap;
}
@container role-page (max-width: 699px) {
  table {
    --field-width: clamp(116px, 48cqi, 152px);
    --action-width: 104px;
  }
}
small,
.cell-note {
  color: v-bind('theme.textColor3');
}
.cell-note {
  display: inline-block;
  max-width: 100%;
  font-size: 13px;
  line-height: 1.4;
}
[data-menu-status] {
  display: block;
  max-width: 12em;
  white-space: normal;
  font-weight: 400;
}
input[type='checkbox'] {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: v-bind('theme.primaryColor');
}
.matrix-viewport :deep(select) {
  display: block;
  width: 100%;
  max-width: 9rem;
  min-width: 0;
  color: v-bind('theme.textColor2');
  background: v-bind('theme.cardColor');
  border: 1px solid v-bind('theme.borderColor');
  border-radius: v-bind('theme.borderRadius');
  padding: 3px;
  font: inherit;
}
:focus-visible,
.matrix-viewport :deep(select:focus-visible) {
  outline: 2px solid v-bind('theme.primaryColor');
  outline-offset: 2px;
}
</style>
