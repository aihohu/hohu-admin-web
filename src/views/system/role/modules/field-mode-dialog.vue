<script setup lang="ts">
import { NButton, NModal } from 'naive-ui';
import { $t } from '@/locales';
import type { MatrixColumn } from '@/hooks/business/role-field-matrix';

defineProps<{
  mode: Api.FieldManagement.ListPolicy['mode'];
  column: MatrixColumn | null;
  columns: MatrixColumn[];
  columnLabel: (column: MatrixColumn) => string;
  impact: { column: MatrixColumn; fields: string[] }[];
  direct: boolean;
  canStart: boolean;
  canCopy: boolean;
  showWarning: boolean;
}>();
const emit = defineEmits<{ select: [column: MatrixColumn]; cancel: []; confirm: [copy: boolean] }>();
const label = (key: string) => $t(`fieldPolicy.${key}`);
</script>

<template>
  <NModal
    :show="true"
    preset="card"
    size="small"
    class="field-mode-dialog"
    :style="{ width: 'min(480px, 100vw - 32px)' }"
    :title="column ? label('applyByColumn') : label(mode)"
    @update:show="open => !open && emit('cancel')"
  >
    <div class="mode-content">
      <template v-if="column">
        <div class="column-options" role="group" :aria-label="label('purpose')">
          <NButton
            v-for="item in columns"
            :key="item"
            size="small"
            :type="column === item ? 'primary' : 'default'"
            :secondary="column === item"
            :aria-pressed="column === item"
            :data-adopt="item"
            @click="emit('select', item)"
          >
            {{ columnLabel(item) }}
          </NButton>
        </div>
        <strong>
          {{ $t('fieldPolicy.matrixAdopt', { purpose: columnLabel(column), mode: label(mode) }) }}
        </strong>
        <p>{{ label(mode === 'restrict_selected' ? 'adoptFollowStart' : 'adoptAllowStart') }}</p>
      </template>
      <template v-else>
        <p>{{ label(mode === 'allow_selected' ? 'allowStart' : 'restrictStart') }}</p>
        <p v-if="columns.length">{{ label('modeScope') }} · {{ columns.map(columnLabel).join(' · ') }}</p>
        <p v-if="showWarning">{{ label('matrixCannotSwitch') }}</p>
      </template>
      <div v-if="impact.length" data-rule-impact class="affected-fields">
        <p>{{ label('ruleImpactHeading') }}</p>
        <p v-for="group in impact" :key="group.column">
          {{ columnLabel(group.column) }} · {{ group.fields.join(label('previewSeparator')) }}
        </p>
      </div>
      <p class="save-hint">{{ label(direct ? 'ruleImpactDirect' : 'ruleImpactTenant') }}</p>
    </div>
    <template #footer>
      <div class="dialog-actions">
        <NButton size="small" @click="emit('cancel')">{{ $t('common.cancel') }}</NButton>
        <NButton
          v-if="column"
          data-confirm-adopt
          type="primary"
          size="small"
          :disabled="!canStart"
          @click="emit('confirm', false)"
        >
          {{ label('adoptPurpose') }}
        </NButton>
        <template v-else>
          <NButton
            size="small"
            :type="mode === 'allow_selected' ? 'default' : 'primary'"
            :disabled="!canStart"
            @click="emit('confirm', false)"
          >
            {{ label(mode === 'allow_selected' ? 'startBlank' : 'startFollow') }}
          </NButton>
          <NButton
            v-if="mode === 'allow_selected'"
            type="primary"
            size="small"
            :disabled="!canCopy"
            @click="emit('confirm', true)"
          >
            {{ label('copyEffective') }}
          </NButton>
        </template>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.mode-content {
  display: grid;
  gap: 10px;
  overflow-wrap: anywhere;
}
.mode-content p {
  margin: 0;
}
.column-options,
.dialog-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.dialog-actions {
  justify-content: flex-end;
}
.affected-fields {
  max-height: min(28vh, 200px);
  overflow: auto;
  padding: 10px 12px;
  background: var(--n-color-embedded);
  border-radius: var(--n-border-radius);
}
.affected-fields p + p {
  margin-top: 4px;
}
.save-hint {
  color: var(--n-text-color-3);
  font-size: 13px;
}
</style>
