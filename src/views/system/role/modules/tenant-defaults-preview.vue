<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { NAlert, NButton, NTable, useDialog } from 'naive-ui';
import type { FieldPolicyRepository } from '@/service/api/field-policy-contract';
import { roleDataScopeRecord } from '@/constants/business';
import { $t } from '@/locales';

const props = defineProps<{
  repository: FieldPolicyRepository;
  manifest: Api.FieldManagement.Manifest;
  reason: string;
  disabled: boolean;
}>();
const emit = defineEmits<{ confirm: [stamp: string, review: string] }>();
const dialog = useDialog();
const review = ref('');
const records = shallowRef<Api.FieldManagement.DefaultsRole[]>([]);
const roles = computed(() =>
  records.value.map(role => {
    const groups = new Map<string, Api.FieldManagement.DefaultChange[]>();
    for (const change of role.changes) {
      const group = groups.get(change.objectId);
      if (group) group.push(change);
      else groups.set(change.objectId, [change]);
    }
    const department = groups.get('system.dept');
    const isContact = (change: Api.FieldManagement.DefaultChange) => ['phone', 'email'].includes(change.fieldId);
    department?.sort((left, right) => Number(isContact(right)) - Number(isContact(left)));
    return { ...role, groups: Array.from(groups, ([objectId, changes]) => ({ objectId, changes })) };
  })
);
const cursor = ref<string | null>('0');
const stamp = ref('');
const busy = ref(false);
const failed = ref(false);
const abort = new AbortController();
onBeforeUnmount(() => abort.abort());
function label(key: string) {
  const id = `fieldPolicy.${key.replaceAll('.', '_')}` as const;
  const value = $t(id);
  return value === id ? key : value;
}
function scopeLabel(scope?: string) {
  return scope && scope in roleDataScopeRecord
    ? $t(roleDataScopeRecord[scope as keyof typeof roleDataScopeRecord])
    : $t('fieldPolicy.roleScope');
}
function useLabel(row: Api.FieldManagement.FieldUse, objectId?: string) {
  const name = objectId === 'ai.message' && row.fieldId === 'content' ? 'messageContent' : row.fieldId;
  return [
    label(name === 'title' ? 'data_title' : name),
    label(row.access.purpose),
    label(row.access.operation),
    row.access.use && label(row.access.use)
  ]
    .filter(Boolean)
    .join(' / ');
}
function level(value: string, access: Api.FieldManagement.Access) {
  return label(value === 'plain' && !['read', 'export'].includes(access.operation) ? 'allow' : value);
}
async function load() {
  if (busy.value || cursor.value === null) return;
  busy.value = true;
  failed.value = false;
  try {
    const page = await props.repository.previewDefaults(
      cursor.value,
      stamp.value || undefined,
      abort.signal,
      review.value || undefined
    );
    if (abort.signal.aborted) return;
    if (
      page.tenantId !== props.manifest.tenantId ||
      page.headVersion !== props.manifest.headVersion ||
      page.epoch !== props.manifest.epoch ||
      (stamp.value && stamp.value !== page.stamp)
    )
      throw new Error('stale preview');
    records.value = [...records.value, ...page.records];
    stamp.value = page.stamp;
    review.value = page.review || '';
    cursor.value = page.nextCursor;
  } catch {
    if (!abort.signal.aborted) {
      failed.value = true;
      records.value = [];
      cursor.value = '0';
      stamp.value = '';
      review.value = '';
    }
  } finally {
    busy.value = false;
  }
}
function confirmSwitch() {
  const proof = review.value;
  const reason = props.reason;
  if (!proof || cursor.value !== null || props.disabled || !reason.trim()) return;
  const expanded = records.value.reduce((n, role) => n + role.expandedCount, 0);
  const narrowed = records.value.reduce((n, role) => n + role.narrowedCount, 0);
  dialog.warning({
    title: $t('fieldPolicy.confirmDefaults'),
    content:
      $t('fieldPolicy.confirmDefaultsHint', {
        tenant: props.manifest.tenantId,
        count: records.value.length,
        expanded,
        narrowed
      }) +
      (props.manifest.roleFieldSaveEnabled === false
        ? ' ' +
          $t('fieldPolicy.confirmEffectiveEditors', {
            count: records.value.filter(role => role.gainsEffectiveSave).length
          })
        : ''),
    positiveText: $t('fieldPolicy.enableDefaults'),
    negativeText: $t('common.cancel'),
    onPositiveClick: () => {
      if (!abort.signal.aborted && !props.disabled && props.reason === reason && review.value === proof)
        emit('confirm', stamp.value, proof);
    }
  });
}
</script>

<template>
  <section class="mb-16px">
    <NButton v-if="cursor !== null" :loading="busy" size="small" @click="load">
      {{ $t(stamp ? 'fieldPolicy.nextRoles' : 'fieldPolicy.previewDefaults') }}
    </NButton>
    <NAlert v-if="failed" type="warning" class="my-8px">{{ $t('fieldPolicy.defaultsFailed') }}</NAlert>
    <template v-if="stamp">
      <p class="my-8px">{{ $t('fieldPolicy.defaultsScope') }}</p>
      <p v-if="cursor === null && review">
        {{ $t('fieldPolicy.allRolesReviewed', { count: records.length }) }}
      </p>
      <NButton
        v-if="cursor === null && review && manifest.capabilities.activate"
        class="mb-8px"
        :disabled="disabled || !reason.trim()"
        @click="confirmSwitch"
      >
        {{ $t('fieldPolicy.confirmDefaults') }}
      </NButton>
      <NAlert v-if="cursor === null && !review" type="warning">{{ $t('fieldPolicy.incompleteDefaults') }}</NAlert>
      <details v-for="role in roles" :key="role.roleId" class="my-8px">
        <summary>
          {{ role.roleName || $t('fieldPolicy.roleAnchorValue', { id: role.roleId }) }}
          · {{ scopeLabel(role.dataScope) }} ·
          {{ $t('fieldPolicy.impactCount', { count: role.changes.length }) }}
        </summary>
        <p v-if="role.gainsEffectiveSave">{{ $t('fieldPolicy.gainsEffectiveSave') }}</p>
        <p v-if="role.changes.length">
          {{ $t('fieldPolicy.impactDirection', { expanded: role.expandedCount, narrowed: role.narrowedCount }) }}
        </p>
        <details
          v-for="group in role.groups"
          :key="group.objectId"
          class="my-8px pl-12px"
          :open="group.objectId === 'system.dept'"
        >
          <summary>
            {{ label(group.objectId) }} · {{ $t('fieldPolicy.impactCount', { count: group.changes.length }) }}
          </summary>
          <NTable size="small" class="mt-8px">
            <thead>
              <tr>
                <th>{{ $t('fieldPolicy.field') }} / {{ $t('fieldPolicy.purpose') }}</th>
                <th>{{ $t('fieldPolicy.before') }}</th>
                <th>{{ $t('fieldPolicy.after') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="change in group.changes"
                :key="JSON.stringify([change.objectId, change.fieldId, change.action, change.access])"
              >
                <td>
                  {{ useLabel(change, group.objectId) }}
                  <small v-if="change.action" class="block">{{ label(change.action) }}</small>
                </td>
                <td>{{ level(change.before, change.access) }}</td>
                <td>{{ level(change.after, change.access) }}</td>
              </tr>
            </tbody>
          </NTable>
        </details>
        <p v-if="role.optionalContacts?.length">
          {{ $t('fieldPolicy.optionalContacts', { fields: role.optionalContacts.map(label).join('、') }) }}
        </p>
        <details v-for="entry in role.activeAllowlists" :key="entry.objectId" class="my-8px">
          <summary>
            {{ $t('fieldPolicy.activeAllowlist') }} · {{ label(entry.objectId) }} · {{ entry.revisionId }}
          </summary>
          <p>{{ $t('fieldPolicy.explicitDenials') }} ({{ entry.denied.length }})</p>
          <ul>
            <li v-for="rule in entry.denied" :key="JSON.stringify(rule)">
              {{ useLabel(rule, entry.objectId) }}
            </li>
          </ul>
          <p>{{ $t('fieldPolicy.implicitLimits') }} ({{ entry.omitted.length }})</p>
          <ul>
            <li v-for="rule in entry.omitted" :key="JSON.stringify(rule)">
              {{ useLabel(rule, entry.objectId) }}
            </li>
          </ul>
        </details>
        <details v-for="draft in role.pending" :key="draft.objectId" class="my-8px">
          <summary>
            {{ $t('fieldPolicy.pendingRules') }} · {{ label(draft.objectId) }} · {{ draft.beforeRevisionId || '—' }} →
            {{ draft.afterRevisionId || '—' }}
          </summary>
          <ul>
            <li v-for="change in draft.changes" :key="JSON.stringify(change)">
              {{ useLabel(change, draft.objectId) }} · {{ level(change.before, change.access) }} →
              {{ level(change.after, change.access) }}
            </li>
          </ul>
        </details>
      </details>
    </template>
  </section>
</template>
