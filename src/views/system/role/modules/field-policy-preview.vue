<script setup lang="ts">
import { NAlert, NDataTable } from 'naive-ui';
import { computed } from 'vue';
import { $t } from '@/locales';
import { useFieldLabel } from '@/hooks/business/field-policy-labels';
import { fingerprint, ruleKey } from '@/hooks/business/field-policy-rules';
import { fieldPreviewRows, type SummaryRow } from './field-preview-rows';

const props = defineProps<{
  preview: Api.FieldManagement.Preview;
  grouped?: boolean;
  fields?: Api.FieldManagement.Field[];
  document?: Api.FieldManagement.Document;
  listPolicy?: Api.FieldManagement.ListPolicy | null;
  rules?: Api.FieldManagement.Rule[];
}>();
const label = (key: string) => $t(`fieldPolicy.${key.replaceAll('.', '_')}`);
const fieldLabel = useFieldLabel(() => props.fields);
const settings = computed(() =>
  props.document?.listFields && props.rules
    ? fieldPreviewRows(props.document, props.listPolicy, props.rules, props.fields)
    : null
);
const ruleEdits = computed(() =>
  Boolean(props.document && props.rules && fingerprint(props.document.rules) !== fingerprint(props.rules))
);
const importLabels = (uses: readonly string[]) =>
  uses.map(use => label(`preview${use[0].toUpperCase()}${use.slice(1)}`)).join($t('fieldPolicy.previewSeparator'));
const purposeLabels: Record<string, string> = { read: 'matrixRead', query: 'matrixFilter' };
function describeSetting(value: SummaryRow['before']) {
  return value.uses ? $t('fieldPolicy.previewPartial', { uses: importLabels(value.uses) }) : label(value.key);
}
const summaryColumns = computed(() => [
  { key: 'field', title: label('field'), render: (row: SummaryRow) => (row.field ? fieldLabel(row.field) : '—') },
  {
    key: 'purpose',
    title: label('purpose'),
    render: (row: SummaryRow) =>
      [label(purposeLabels[row.purpose] ?? row.purpose), row.access && label(row.access)].filter(Boolean).join(' · ')
  },
  { key: 'before', title: label('before'), render: (row: SummaryRow) => describeSetting(row.before) },
  {
    key: 'after',
    title: label('after'),
    render: (row: SummaryRow) => {
      const text = describeSetting(row.after);
      return row.addedImports?.length
        ? `${text} (${$t('fieldPolicy.previewExpanded', { uses: importLabels(row.addedImports) })})`
        : text;
    }
  }
]);
type Difference = Api.FieldManagement.Preview['diff'][number];
const isContactRead = ({ access }: Difference) =>
  props.grouped &&
  !settings.value &&
  props.document?.objectId === 'system.dept' &&
  access.purpose === 'management.read' &&
  access.operation === 'read';
function describe(row: Difference, side: 'before' | 'after') {
  const value = row[side];
  if (isContactRead(row)) {
    if (!value) return label('fieldChoiceUnset');
    if (value.effect === 'deny') return label('hidden');
    return label(value.level);
  }
  return value ? label(value.effect) + (value.effect === 'allow' ? ' / ' + label(value.level) : '') : label('unset');
}
const columns = computed(() => [
  {
    key: 'fieldId',
    title: label('field'),
    render: (row: Api.FieldManagement.Preview['diff'][number]) => fieldLabel(row.fieldId)
  },
  {
    key: 'access',
    title: label('purpose'),
    render: (row: Api.FieldManagement.Preview['diff'][number]) =>
      isContactRead(row)
        ? label('matrixRead')
        : label(row.access.purpose.replaceAll('.', '_')) + ' / ' + label(row.access.operation)
  },
  {
    key: 'before',
    title: label('before'),
    render: (row: Api.FieldManagement.Preview['diff'][number]) => describe(row, 'before')
  },
  {
    key: 'after',
    title: label('after'),
    render: (row: Api.FieldManagement.Preview['diff'][number]) => describe(row, 'after')
  }
]);
</script>

<template>
  <section class="my-16px" :aria-label="label('preview')">
    <div v-if="settings" data-field-preview>
      <h3 v-if="!grouped" tabindex="-1" class="mb-2 font-medium">{{ label('previewSettings') }}</h3>
      <NDataTable
        v-if="settings.length"
        :columns="summaryColumns"
        :data="settings"
        :row-key="(row: SummaryRow) => row.id"
        :pagination="settings.length > 50 ? { pageSize: 50 } : false"
        size="small"
      />
      <p v-else-if="!ruleEdits">{{ label('previewNoSettingChanges') }}</p>
    </div>
    <NAlert v-if="!grouped" type="info" class="mt-2">{{ label('abstractPreview') }}</NAlert>
    <component
      :is="settings ? 'details' : 'div'"
      v-if="!grouped || !settings || ruleEdits || preview.changeCount > 0"
      :open="settings && ruleEdits && !settings.length ? true : undefined"
      class="mt-3"
    >
      <summary v-if="settings">{{ $t('fieldPolicy.previewRuleDetails', { count: preview.changeCount }) }}</summary>
      <p v-else-if="preview.listMode" class="my-2">{{ label(preview.listMode) }}</p>
      <NDataTable :columns="columns" :data="preview.diff" :row-key="ruleKey" size="small" :scroll-x="550" />
      <p v-if="preview.sampleTruncated">{{ label('samplesTruncated') }}</p>
    </component>
  </section>
</template>
