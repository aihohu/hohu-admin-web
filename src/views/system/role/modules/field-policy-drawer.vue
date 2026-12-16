<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, toRef, watch } from 'vue';
import {
  NAlert,
  NButton,
  NDivider,
  NCard,
  NEmpty,
  NFormItem,
  NInput,
  NSpace,
  NSpin,
  NTag,
  useDialog,
  useMessage
} from 'naive-ui';
import type { FieldPolicyRepository } from '@/service/api/field-policy-contract';
import { useFieldPolicy } from '@/hooks/business/field-policy-management';
import { roleDataScopeRecord } from '@/constants/business';
import { $t } from '@/locales';
import { ruleKey, fingerprint } from '@/hooks/business/field-policy-rules';
import { fieldPreviewRows } from './field-preview-rows';
import RoleChangeReview from './role-change-review.vue';
import RoleMenuTree from './role-menu-tree.vue';
import { useRoleMenuDraft } from './role-menu-draft';
import { fieldMenuHints, fieldMenuHintsKey, projectedMenuGrants } from './field-menu-hints';
import DepartmentContactMatrix from './department-contact-matrix.vue';
import UserListPermissions from './user-list-permissions.vue';
import FieldPolicyPreview from './field-policy-preview.vue';
import TenantDefaultsPreview from './tenant-defaults-preview.vue';

const props = defineProps<{
  roleId: string;
  identity: string;
  repository: FieldPolicyRepository;
  maintenance?: boolean;
  canMenu?: boolean;
  canEditRole?: boolean;
}>();
const emit = defineEmits<{ navigate: [target: 'menu' | 'edit'] }>();
const visible = defineModel<boolean>('visible', { default: false });
const dialog = useDialog();
const message = useMessage();
const model = useFieldPolicy({
  roleId: toRef(props, 'roleId'),
  identity: toRef(props, 'identity'),
  maintenance: Boolean(props.maintenance),
  repository: props.repository
});
const {
  document,
  catalog,
  manifest,
  objectId,
  pendingObjectId,
  rules,
  reason,
  busy,
  dirty,
  editable,
  reloadRequired,
  unknownRequest,
  previewResult,
  manifestPreview,
  history,
  canPublish,
  canReady,
  canActivate
} = model;
const label = (key: string) => $t(`fieldPolicy.${key.replaceAll('.', '_')}`);
const canGiveReason = computed(() => {
  const caps = document.value?.capabilities;
  return !busy.value && !reloadRequired.value && !unknownRequest.value && (caps?.edit || caps?.freeze);
});
const showComparison = ref(false);
const directSave = computed(() => !props.maintenance && document.value?.saveEffective === true);
const roleTitle = computed(
  () =>
    document.value?.role.roleName ??
    $t('fieldPolicy.roleAnchorValue', {
      id: document.value?.role.roleId ?? ''
    })
);
const object = computed(() => catalog.value?.objects.find(o => o.objectId === objectId.value));
const changeCount = computed(() =>
  model.changes.value.reduce((total, { document: doc, data }) => {
    const fields = catalog.value?.objects.find(item => item.objectId === doc.objectId)?.fields;
    const entries = fieldPreviewRows(doc, data.listPolicy, data.rules, fields);
    if (entries.length) return total + entries.length;
    const original = new Map(doc.rules.map(rule => [ruleKey(rule), fingerprint([rule])]));
    let count = 0;
    for (const rule of data.rules) {
      const key = ruleKey(rule);
      if (original.get(key) !== fingerprint([rule])) count++;
      original.delete(key);
    }
    return total + Math.max(1, count + original.size);
  }, 0)
);
const departmentMatrix = computed(() => objectId.value === 'system.dept');
const hasEditor = computed(() => {
  const doc = document.value;
  if (!doc || !object.value || doc.objectId !== object.value.objectId) return false;
  return departmentMatrix.value ? Boolean(doc.ruleFields) : Boolean(doc.listFields && doc.listAccesses);
});
const scopeLabel = computed(() => {
  const scope = document.value?.role.dataScope as Api.SystemManage.Role['dataScope'] | undefined;
  return scope && scope in roleDataScopeRecord ? $t(roleDataScopeRecord[scope]) : label('fixed');
});
watch([visible, () => props.roleId, () => props.identity], ([open]) => {
  if (open) model.load();
  else model.reset();
});

const menu = useRoleMenuDraft(
  () => (visible.value && props.identity && props.canMenu ? JSON.stringify([props.identity, props.roleId]) : ''),
  () => props.roleId
);
const menuRefreshRequired = ref(false);
const modified = computed(() => dirty.value || menu.dirty.value);
const comparing = computed(() => !props.maintenance && showComparison.value && modified.value);
const actionsLocked = computed(
  () =>
    busy.value ||
    menu.saving.value ||
    menuRefreshRequired.value ||
    reloadRequired.value ||
    Boolean(unknownRequest.value)
);
const projected = computed(() => {
  const current = document.value;
  if (
    !current ||
    !directSave.value ||
    !current.menuRequirements ||
    !menu.loaded.value ||
    menuRefreshRequired.value ||
    !menu.dirty.value
  )
    return current;
  return projectedMenuGrants(current, menu.checked.value);
});
function canUse(purpose: keyof Api.FieldManagement.FieldSelections, field: string) {
  const value = projected.value;
  return value?.actionGrants?.[purpose] === true && !value.unavailableFields?.[purpose]?.includes(field);
}
watch(menu.checked, () => {
  showComparison.value = false;
});
const menuHints = computed(() => {
  const current = menu.loaded.value && !menuRefreshRequired.value;
  return fieldMenuHints(
    projected.value,
    current ? menu.original.value : undefined,
    current ? menu.checked.value : undefined
  );
});
provide(fieldMenuHintsKey, (column, field) => menuHints.value(column, field));
watch(
  catalog,
  (next, previous) => {
    // Only a version change during navigation invalidates the menu draft.
    // A field-only save advances the version without changing the menu.
    if (!next || !previous || !pendingObjectId.value || !props.canMenu) return;
    if (menu.dirty.value) menuRefreshRequired.value = true;
    else void menu.load();
  },
  { flush: 'sync' }
);
const fieldHeading = ref<HTMLElement>();
const navigation = ref<HTMLElement>();
const previewPanel = ref<HTMLElement>();
const previewButton = ref<InstanceType<typeof NButton>>();
const menuToggle = ref<InstanceType<typeof NButton>>();
const menuFolded = ref(false);
const selectedMenuLabel = ref('');
let editedControl: HTMLElement | undefined;
function rememberChange(event: Event) {
  if (event.target instanceof HTMLElement && event.target.closest('td, th, .rule-choice')) editedControl = event.target;
}
// On narrow screens the sticky action bar appears after the first change.
// Keep the edited row above it without moving either desktop scroll area.
watch(
  dirty,
  changed => {
    if (!changed || !directSave.value || !editedControl?.isConnected) return;
    const page = editedControl.closest<HTMLElement>('.permission-page');
    const bar = page?.querySelector<HTMLElement>('.field-actions');
    if (!page || !bar || getComputedStyle(bar).position !== 'sticky') return;
    const row = editedControl.closest('tr') ?? editedControl;
    const covered = row.getBoundingClientRect().bottom + 8 - bar.getBoundingClientRect().top;
    if (covered > 0) page.scrollTop += covered;
  },
  { flush: 'post' }
);
function showTarget(target?: HTMLElement) {
  const page = target?.closest<HTMLElement>('.permission-page');
  if (!target || !page) return;
  target.focus({ preventScroll: true });
  const menuCard = navigation.value?.closest<HTMLElement>('.menu-folded');
  const inset = menuCard && getComputedStyle(menuCard).position === 'sticky' ? menuCard.offsetHeight : 0;
  const top = page.getBoundingClientRect().top + inset + 8;
  const bounds = target.getBoundingClientRect();
  if ((inset && target === fieldHeading.value) || bounds.top < top || bounds.top > top + page.clientHeight / 2)
    page.scrollTop += bounds.top - top;
}
async function previewFields() {
  if (comparing.value) {
    showComparison.value = false;
    await nextTick();
    showTarget(fieldHeading.value);
    return;
  }
  const current = captureContext();
  if (!props.maintenance) {
    if (actionsLocked.value || !modified.value) return;
    if (dirty.value && !(await model.reviewEffective())) return;
    if (!current()) return;
    showComparison.value = true;
    menuFolded.value = true;
    await nextTick();
    if (current()) showTarget(previewPanel.value);
    return;
  }
  const previous = previewResult.value;
  await model.preview();
  await nextTick();
  if (current() && previewResult.value && previewResult.value !== previous)
    showTarget(previewPanel.value?.querySelector<HTMLElement>('h3') ?? previewPanel.value);
}
async function cancelFields() {
  if (!props.maintenance) {
    menu.discard();
    showComparison.value = false;
  }
  model.discardChanges();
  await nextTick();
  showTarget(editedControl?.isConnected && editedControl.getClientRects().length ? editedControl : fieldHeading.value);
}
const expandedMenus = ref<string[]>();
const activeEntry = ref('');
const fallbackObjects = computed(() =>
  (catalog.value?.objects ?? []).filter(item => !item.menuEntries?.some(entry => menu.states.value.has(entry.menuId)))
);
const fieldToggle = ref<InstanceType<typeof NButton>>();
const fieldsOpen = ref(true);
const purpose = ref<keyof Api.FieldManagement.FieldSelections>('read');
watch([visible, () => props.identity, () => props.roleId], () => {
  showComparison.value = false;
  purpose.value = 'read';
  expandedMenus.value = undefined;
  menuFolded.value = false;
  selectedMenuLabel.value = '';
  editedControl = undefined;
  activeEntry.value = '';
  menuRefreshRequired.value = false;
  fieldsOpen.value = !props.canMenu;
});
let navigationIntent = 0;
async function openFields(target: string, use: Api.FieldManagement.EntryPurpose, opener: EventTarget | null) {
  if (
    !(opener instanceof HTMLElement) ||
    (busy.value && !pendingObjectId.value) ||
    pendingObjectId.value === target ||
    menu.saving.value ||
    reloadRequired.value ||
    unknownRequest.value ||
    !catalog.value?.objects.some(o => o.objectId === target)
  )
    return;
  const entry = opener.dataset.fieldEntry ?? target;
  const identity = props.identity;
  const role = props.roleId;
  const intent = ++navigationIntent;
  if (objectId.value !== target || pendingObjectId.value) {
    if (props.maintenance && !pendingObjectId.value && !(await confirmLeave(false))) return;
    if (intent !== navigationIntent || props.identity !== identity || props.roleId !== role || !visible.value) return;
    if (!(await model.selectObject(target))) return;
    if (intent !== navigationIntent || !visible.value || props.identity !== identity || props.roleId !== role) return;
  }
  showComparison.value = false;
  if (activeEntry.value !== entry) editedControl = undefined;
  activeEntry.value = entry;
  menuFolded.value = true;
  selectedMenuLabel.value = opener.dataset.menuLabel ?? label(target);
  purpose.value = use === 'import' ? 'importCreate' : use;
  fieldsOpen.value = true;
  await nextTick();
  showTarget(fieldHeading.value);
}
async function toggleFields() {
  fieldsOpen.value = !fieldsOpen.value;
  await nextTick();
  if (fieldsOpen.value) fieldHeading.value?.focus();
  else {
    const origin = Array.from(navigation.value?.querySelectorAll<HTMLElement>('[data-field-entry]') ?? []).find(
      button => button.dataset.fieldEntry === activeEntry.value
    );
    const fold = menuToggle.value?.$el as HTMLElement | undefined;
    if (menuFolded.value && fold?.getClientRects().length) fold.focus();
    else (origin ?? fieldToggle.value?.$el)?.focus();
  }
}
async function toggleNavigation() {
  menuFolded.value = !menuFolded.value;
  await nextTick();
  const target = menuFolded.value && fieldsOpen.value ? fieldHeading.value : menuToggle.value?.$el;
  showTarget(target);
}
async function saveMenu() {
  if (
    menuRefreshRequired.value ||
    busy.value ||
    dirty.value ||
    reloadRequired.value ||
    unknownRequest.value ||
    !props.canMenu
  )
    return;
  if (await menu.save()) {
    message.success(label('menusSaved'));
    await Promise.all([model.load(), menu.load()]);
  }
}
async function checkReceipt() {
  await model.checkReceipt();
  if (visible.value && !unknownRequest.value && !props.maintenance && props.canMenu) await menu.load();
}
async function refresh() {
  if (!(await confirmLeave())) return;
  menuRefreshRequired.value = false;
  await Promise.all([model.load(), menu.load()]);
}
function captureContext() {
  const identity = props.identity;
  const role = props.roleId;
  const value = document.value;
  return () => visible.value && props.identity === identity && props.roleId === role && document.value === value;
}
function confirmLeave(includeMenus = true): Promise<boolean> {
  if (busy.value || menu.saving.value) return Promise.resolve(false);
  if (!dirty.value && !(includeMenus && menu.dirty.value) && !unknownRequest.value) return Promise.resolve(true);
  const isCurrent = captureContext();
  return new Promise(resolve => {
    dialog.warning({
      title: label('discardTitle'),
      content: label(unknownRequest.value ? 'unknownHint' : 'discardHint'),
      positiveText: $t('common.confirm'),
      negativeText: $t('common.cancel'),
      onPositiveClick: () => resolve(isCurrent()),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
      onAfterLeave: () => resolve(false)
    });
  });
}
function refreshRole(roleId: string) {
  if (visible.value && props.roleId === roleId) void model.load();
}
defineExpose({ confirmLeave, refreshRole });
async function leaving(done: () => void, includeMenus = true) {
  if (await confirmLeave(includeMenus)) done();
}
function close() {
  leaving(() => {
    visible.value = false;
  });
}
async function navigate(target: 'menu' | 'edit') {
  if (!busy.value && !unknownRequest.value && (await confirmLeave())) emit('navigate', target);
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (visible.value && (dirty.value || menu.dirty.value || menu.saving.value || unknownRequest.value || busy.value)) {
    event.preventDefault();
    event.returnValue = '';
  }
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
const publishHeading = ref<HTMLElement>();
const needsDefaultsReview = computed(() => {
  const state = manifest.value;
  return (
    state?.roleFieldSaveEnabled === false ||
    state?.functionFieldDefaults === false ||
    state?.departmentContactDefaults === false
  );
});
const needsActivationPermission = computed(() => {
  const blockers = manifest.value?.activationBlockers ?? [];
  return blockers.includes('ACTIVATION_AUTHORITY_REQUIRED') && !blockers.includes('QUALIFICATION_REQUIRED');
});
const publishStep = computed(() => {
  const state = manifest.value;
  if (manifestPreview.value) return 'build';
  if (!state?.candidateManifestId || state.candidateManifestDigest === state.activeManifestDigest) return 'review';
  return state.canActivate && !model.readyExpired.value ? 'activate' : 'ready';
});
async function save() {
  if (!props.maintenance) {
    if (actionsLocked.value || !modified.value) return;
    if (!dirty.value) {
      await saveMenu();
      return;
    }
    if (!directSave.value || (menu.dirty.value && !props.canMenu)) return;
    const selection = menu.dirty.value
      ? { before: [...menu.original.value], after: [...menu.checked.value] }
      : undefined;
    const summary =
      selection || model.changes.value.length > 1
        ? $t('fieldPolicy.permissionsSummary', {
            menus: menu.changes.value.length,
            fields: changeCount.value,
            objects: model.changes.value.length
          })
        : $t('fieldPolicy.roleAuditSummary', {
            object: model.changes.value[0].document.objectId,
            count: changeCount.value
          });
    if (await model.saveEffective(summary, selection)) {
      if (selection) menu.accept();
      showComparison.value = false;
      message.success(label(selection ? 'permissionsSaved' : 'roleChangeEffective'));
    }
    return;
  }
  if (await model.publish()) {
    message.success(label(document.value?.saveEffective ? 'roleChangeEffective' : 'candidateSaved'));
    await nextTick();
    publishHeading.value?.focus();
  }
}
async function enableDefaults(stamp: string, review: string) {
  if (visible.value && (await model.confirmDefaults(stamp, review))) message.success(label('defaultsEnabled'));
}
function confirmManifest() {
  const isCurrent = captureContext();
  const preview = manifestPreview.value;
  dialog.warning({
    title: label('sealManifest'),
    content: $t('fieldPolicy.tenantManifestHint', {
      count: manifestPreview.value?.items.length ?? 0
    }),
    positiveText: $t('common.confirm'),
    negativeText: $t('common.cancel'),
    onPositiveClick: async () => {
      if (!isCurrent() || manifestPreview.value !== preview) return;
      if (await model.buildManifest()) message.success(label('manifestSaved'));
    }
  });
}
function confirmFreeze() {
  const isCurrent = captureContext();
  dialog.warning({
    title: label('freeze'),
    content: label('freezeClosureHint'),
    positiveText: $t('common.confirm'),
    negativeText: $t('common.cancel'),
    onPositiveClick: async () => {
      if (!isCurrent()) return;
      await model.freeze();
    }
  });
}
function confirmActivation(operation: 'ready' | 'activate') {
  const isCurrent = captureContext();
  const state = manifest.value;
  if (!state || !(operation === 'ready' ? canReady.value : canActivate.value)) return;
  dialog.warning({
    title: label(operation),
    content: $t('fieldPolicy.activationConfirm', {
      tenant: state.tenantId,
      count: state.items.length,
      digest: state.candidateManifestDigest
    }),
    positiveText: $t('common.confirm'),
    negativeText: $t('common.cancel'),
    onPositiveClick: async () => {
      if (!isCurrent() || manifest.value !== state) return;
      const result = operation === 'ready' ? await model.readyManifest() : await model.activateManifest();
      if (result) message.success(label(operation === 'ready' ? 'activationReady' : 'activated'));
    }
  });
}
</script>

<template>
  <NCard
    v-if="visible"
    data-testid="role-permissions"
    size="small"
    :bordered="false"
    class="permission-page overflow-auto"
    :class="{ daily: !maintenance }"
  >
    <div class="page-title">
      <NButton text size="small" @click="close">
        <template #icon><IconMdiArrowLeft /></template>
        {{ label('returnToRoles') }}
      </NButton>
      <h1>
        {{ document ? $t('fieldPolicy.roleHeading', { role: roleTitle }) : label('rolePermissions') }}
      </h1>
      <NTag v-if="dirty || menu.dirty.value" size="small" type="warning">{{ label('draft') }}</NTag>
      <NButton
        text
        size="small"
        class="refresh"
        :aria-label="label('reload')"
        :disabled="busy || menu.saving.value || !!unknownRequest"
        @click="refresh"
      >
        <template #icon>
          <IconMdiRefresh class="text-icon" :class="{ 'animate-spin': busy && !pendingObjectId }" />
        </template>
        {{ label('reload') }}
      </NButton>
    </div>
    <NSpin :show="(busy && !pendingObjectId) || menu.saving.value">
      <NAlert v-if="reloadRequired" type="warning" class="mb-16px">{{ label('reloadRequired') }}</NAlert>
      <NAlert v-if="unknownRequest" type="warning" class="mb-16px">
        {{ label('unknownHint') }}
        <p class="break-all">{{ unknownRequest }}</p>
        <NButton :disabled="busy" @click="checkReceipt">{{ label('checkReceipt') }}</NButton>
      </NAlert>
      <template v-if="document && object">
        <NAlert v-if="!document.capabilities.edit" type="info" class="mb-16px">{{ label('readOnly') }}</NAlert>
        <div class="role-context">
          <span v-if="document.role.roleCode">
            {{ $t('page.system.role.roleCode') }} · {{ document.role.roleCode }}
          </span>
          <span>{{ label('tenant') }} · {{ document.tenantId }}</span>
          <span>
            {{ $t('page.system.role.dataScope.label') }} · {{ scopeLabel }}
            <NButton v-if="canEditRole" text size="small" type="primary" @click="navigate('edit')">
              {{ $t('common.edit') }}
            </NButton>
          </span>
        </div>
        <div class="permission-columns">
          <NCard
            size="small"
            :segmented="{ content: true }"
            class="permission-card menu-card"
            :class="{ 'menu-folded': menuFolded }"
          >
            <template #header>
              {{ label(canMenu ? 'menuHeading' : 'object') }}
              <span v-if="menuFolded && selectedMenuLabel" class="narrow-object">· {{ selectedMenuLabel }}</span>
            </template>
            <template #header-extra>
              <NButton
                ref="menuToggle"
                text
                size="small"
                class="menu-toggle"
                :aria-expanded="!menuFolded"
                @click="toggleNavigation"
              >
                {{ label(menuFolded ? 'expandNavigation' : 'collapseNavigation') }}
              </NButton>
              <NButton
                v-if="maintenance && menu.dirty.value"
                size="small"
                type="primary"
                ghost
                :loading="menu.saving.value"
                :disabled="menuRefreshRequired || busy || dirty || reloadRequired || !!unknownRequest"
                @click="saveMenu"
              >
                {{ label('saveMenus') }}
              </NButton>
            </template>
            <NAlert v-if="menuRefreshRequired" type="warning" class="mb-8px">
              {{ label('menuChangeNeedsReload') }}
            </NAlert>
            <p v-else-if="maintenance && menu.dirty.value" class="menu-hint">
              {{ label(dirty ? 'saveFieldDraftFirst' : 'menuSaveHint') }}
            </p>
            <div ref="navigation" class="tree-holder">
              <NSpin :show="menu.loading.value">
                <RoleMenuTree
                  v-if="menu.loaded.value"
                  v-model:expanded-keys="expandedMenus"
                  :menu="menu"
                  :objects="catalog?.objects ?? []"
                  :active-entry="fieldsOpen ? activeEntry : ''"
                  :disabled="(busy && !pendingObjectId) || menu.saving.value || reloadRequired || !!unknownRequest"
                  @fields="openFields"
                />
                <NEmpty v-else-if="canMenu && !menu.loading.value" :description="label('relationUnavailable')" />
                <NSpace v-if="!menu.loading.value && fallbackObjects.length" vertical>
                  <NButton
                    v-for="item in fallbackObjects"
                    :key="item.objectId"
                    text
                    :data-field-object="item.objectId"
                    :data-field-entry="item.objectId"
                    :aria-current="item.objectId === objectId ? 'true' : undefined"
                    @click="openFields(item.objectId, 'read', $event.currentTarget)"
                  >
                    {{ label(item.objectId) }}
                  </NButton>
                </NSpace>
              </NSpin>
            </div>
          </NCard>
          <NCard
            size="small"
            :segmented="{ content: true }"
            class="permission-card field-card"
            :aria-busy="Boolean(pendingObjectId)"
          >
            <template #header>
              <div class="field-title">
                <h2 ref="fieldHeading" tabindex="-1">{{ label(comparing ? 'viewChanges' : 'title') }}</h2>
                <span v-if="!comparing && fieldsOpen" class="object-name">{{ label(objectId) }}</span>
                <NSpin
                  v-if="pendingObjectId"
                  :size="14"
                  :aria-label="$t('fieldPolicy.loadingObject', { object: label(pendingObjectId) })"
                />
              </div>
            </template>
            <template #header-extra>
              <NButton
                v-if="!comparing && (activeEntry || !canMenu)"
                ref="fieldToggle"
                text
                size="small"
                :aria-expanded="fieldsOpen"
                @click="toggleFields"
              >
                {{ label(fieldsOpen ? 'collapseFields' : 'expandFields') }}
              </NButton>
            </template>
            <div
              v-if="comparing"
              ref="previewPanel"
              class="field-comparison"
              tabindex="-1"
              role="region"
              :aria-label="label('viewChanges')"
            >
              <RoleChangeReview :menus="menu.changes.value" :reviews="model.reviews.value" :catalog="catalog" />
            </div>
            <NEmpty v-else-if="!fieldsOpen" :description="label('openFieldsHint')" class="empty-fields" />
            <NEmpty v-else-if="!hasEditor" :description="label('missingDeclaration')" class="empty-fields" />
            <div
              v-if="hasEditor"
              v-show="fieldsOpen && !comparing"
              class="field-workspace"
              @change.capture="rememberChange"
            >
              <div class="editor-pane">
                <p v-if="!maintenance && !directSave && document.capabilities.edit" class="menu-hint" role="status">
                  {{ label(document.roleFieldSaveEnabled ? 'directSavePaused' : 'directSavePending') }}
                </p>
                <button
                  v-if="maintenance || modified"
                  class="skip-fields"
                  type="button"
                  @click="showTarget(previewButton?.$el)"
                >
                  {{ label('skipFields') }}
                </button>
                <p v-if="maintenance && menu.dirty.value && !document.actionMenuIds" class="menu-hint" role="status">
                  {{ label('menuFieldsAfterSave') }}
                </p>
                <UserListPermissions
                  v-if="!departmentMatrix && document.listFields"
                  v-model:purpose="purpose"
                  :fields="object?.fields"
                  :document="document"
                  :can-use="canUse"
                  :rules="rules"
                  :policy="model.listPolicy.value"
                  :disabled="!editable || menu.saving.value"
                  @change="model.setListPolicy"
                  @rules="model.setRules"
                />
                <DepartmentContactMatrix
                  v-else-if="departmentMatrix && object"
                  :document="document"
                  :object="object"
                  :rules="rules"
                  :can-use="canUse"
                  :focused-column="purpose === 'create' || purpose === 'update' ? purpose : 'read'"
                  :disabled="!editable || menu.saving.value"
                  @change="model.setRules"
                />
              </div>
              <div
                v-if="maintenance && previewResult"
                ref="previewPanel"
                class="field-comparison"
                tabindex="-1"
                role="region"
                :aria-label="label('previewSettings')"
              >
                <FieldPolicyPreview
                  :preview="previewResult"
                  :fields="object?.fields"
                  :document="document"
                  :list-policy="model.listPolicy.value"
                  :rules="rules"
                />
                <NFormItem v-if="maintenance" :label="label('reason')" class="mt-16px">
                  <NInput
                    v-model:value="reason"
                    type="textarea"
                    :maxlength="500"
                    :input-props="{ 'aria-label': label('reason') }"
                    :disabled="!canGiveReason"
                  />
                </NFormItem>
              </div>
              <div v-if="maintenance" class="field-actions" :class="{ changed: dirty }">
                <NButton
                  ref="previewButton"
                  size="small"
                  :disabled="busy || reloadRequired || !!unknownRequest"
                  @click="previewFields"
                >
                  {{ label('preview') }}
                </NButton>
                <NButton size="small" type="primary" :disabled="!canPublish || menu.saving.value" @click="save">
                  {{ label(document.saveEffective ? 'saveAndApply' : 'saveCandidate') }}
                </NButton>
                <NButton
                  v-if="history.length"
                  size="small"
                  :disabled="!editable || menu.saving.value"
                  @click="model.undo"
                >
                  {{ label('undo') }}
                </NButton>
                <NButton v-if="dirty" size="small" :disabled="!editable || menu.saving.value" @click="cancelFields">
                  {{ label('discardFieldChanges') }}
                </NButton>
              </div>
            </div>
            <template v-if="maintenance && manifest && !document.saveEffective">
              <NDivider />
              <h3 ref="publishHeading" tabindex="-1" class="mb-8px text-base font-semibold">
                {{ label('tenantManifest') }}
              </h3>
              <p class="mb-12px">{{ label('publishScope') }}</p>
              <NFormItem v-if="!previewResult || !fieldsOpen" :label="label('reason')" class="mt-16px">
                <NInput
                  v-model:value="reason"
                  type="textarea"
                  :maxlength="500"
                  :input-props="{ 'aria-label': label('reason') }"
                  :disabled="!canGiveReason"
                />
              </NFormItem>

              <NAlert
                v-if="manifest?.activationBlockers.includes('QUALIFICATION_REQUIRED')"
                type="warning"
                class="mb-12px"
              >
                {{ label('qualificationRequired') }}
              </NAlert>
              <p v-if="needsActivationPermission" class="mb-12px">
                {{ label('activationPermission') }}
              </p>
              <NSpace>
                <NButton v-if="publishStep === 'review'" :disabled="!editable || dirty" @click="model.reviewManifest">
                  {{ label('previewManifest') }}
                </NButton>
                <NButton
                  v-if="publishStep === 'build'"
                  :disabled="!editable || dirty || !reason.trim()"
                  @click="confirmManifest"
                >
                  {{ label('sealManifest') }}
                </NButton>
                <NButton v-if="publishStep === 'ready'" :disabled="!canReady" @click="confirmActivation('ready')">
                  {{ label('ready') }}
                </NButton>
                <NButton
                  v-if="publishStep === 'activate'"
                  type="primary"
                  :disabled="!canActivate"
                  @click="confirmActivation('activate')"
                >
                  {{ label('activate') }}
                </NButton>
              </NSpace>
              <details
                v-if="manifestPreview || (manifest?.candidateManifestId && publishStep !== 'review')"
                class="mt-12px"
              >
                <summary>
                  {{
                    $t('fieldPolicy.tenantManifestHint', {
                      count: (manifestPreview?.items ?? manifest?.items ?? []).length
                    })
                  }}
                </summary>
                <ul>
                  <li
                    v-for="item in manifestPreview?.items ?? manifest?.items"
                    :key="item.roleId + '/' + item.objectId"
                  >
                    {{ label('roleAnchor') }} {{ item.roleId }} ·
                    {{ label(item.objectId) }}
                  </li>
                </ul>
              </details>
            </template>
            <details
              v-if="maintenance && manifest && (needsDefaultsReview || manifest.activeManifestDigest)"
              class="mt-16px"
            >
              <summary>{{ label('maintenanceActions') }}</summary>
              <NFormItem
                v-if="document.saveEffective && (!previewResult || !fieldsOpen)"
                :label="label('reason')"
                class="mt-16px"
              >
                <NInput
                  v-model:value="reason"
                  type="textarea"
                  :maxlength="500"
                  :input-props="{ 'aria-label': label('reason') }"
                  :disabled="!canGiveReason"
                />
              </NFormItem>

              <TenantDefaultsPreview
                v-if="needsDefaultsReview"
                :key="[identity, roleId, manifest.tenantId, manifest.headVersion, manifest.epoch].join('/')"
                :repository="repository"
                :manifest="manifest"
                :reason="reason"
                :disabled="busy || dirty || reloadRequired || !!unknownRequest"
                @confirm="enableDefaults"
              />
              <NButton
                v-if="manifest.activeManifestDigest && document.capabilities.freeze"
                size="small"
                type="warning"
                class="mt-12px"
                :disabled="busy || reloadRequired || !!unknownRequest || !reason.trim()"
                @click="confirmFreeze"
              >
                {{ label('freeze') }}
              </NButton>
            </details>
          </NCard>
        </div>
        <div
          v-if="!maintenance && (canMenu || (directSave && document.capabilities.edit))"
          class="field-actions role-actions"
          :class="{ changed: modified }"
        >
          <div class="change-summary">
            <span v-if="modified" role="status" class="change-counts">
              <span v-if="menu.dirty.value">
                {{ $t('fieldPolicy.menuChangeCount', { count: menu.changes.value.length }) }}
              </span>
              <span v-if="menu.dirty.value && dirty">·</span>
              <span v-if="dirty">{{ $t('fieldPolicy.fieldChangeCount', { count: changeCount }) }}</span>
            </span>
            <NButton
              v-if="modified"
              ref="previewButton"
              data-review-fields
              text
              type="primary"
              size="small"
              :disabled="actionsLocked"
              @click="previewFields"
            >
              {{ label(comparing ? 'resumeEditing' : 'viewChanges') }}
            </NButton>
          </div>
          <NButton v-if="modified" data-cancel-fields size="small" :disabled="actionsLocked" @click="cancelFields">
            {{ label('discardFieldChanges') }}
          </NButton>
          <NButton
            data-save-fields
            type="primary"
            size="small"
            :disabled="!modified || actionsLocked || (dirty && !editable)"
            @click="save"
          >
            {{ label('saveFields') }}
          </NButton>
        </div>
      </template>
      <NEmpty v-else-if="!busy" :description="label('loadingFailed')" />
    </NSpin>
  </NCard>
</template>

<style scoped>
.permission-page.daily {
  flex: 1 1 auto;
  min-height: 0;
}
.permission-page {
  /* Capture the card surface before the loading spinner overrides --n-color. */
  --role-surface: var(--n-color);
  --role-divider: var(--n-border-color);

  container: role-page / inline-size;
}
.page-title,
.field-title,
.role-context {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.page-title {
  margin: 0 0 4px;
}
.page-title h1 {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: 18px;
  line-height: 1.4;
  font-weight: 500;
}
.refresh {
  margin-inline-start: auto;
}
.role-context {
  gap: 8px 24px;
  color: var(--n-text-color-2);
  padding-block: 3px;
}
.role-context span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.permission-columns {
  display: grid;
  align-items: start;
  gap: 16px;
  margin: 16px 0;
}
.permission-card {
  min-width: 0;
  border-radius: 8px;
}
.permission-card :deep(.n-card-header) {
  min-height: 48px;
  padding: 8px 16px;
}
.field-title {
  gap: 8px;
}
.object-name {
  color: var(--n-text-color-2);
  font-size: 14px;
  font-weight: 400;
}
.object-name::before {
  content: '·';
  margin-inline-end: 8px;
}
.field-title h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
}
.permission-card :deep([aria-current='true']) {
  font-weight: 600;
  text-decoration: underline;
}
.empty-fields {
  margin: 4rem auto;
}
.menu-hint {
  margin: 0 0 8px;
}
@container role-page (min-width: 780px) {
  .permission-columns {
    grid-template-columns: clamp(240px, 22%, 280px) minmax(0, 1fr);
  }
}
.narrow-object,
.menu-toggle {
  display: none;
}
.skip-fields:not(:focus-visible) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.skip-fields:focus-visible {
  color: var(--n-text-color);
  outline: 2px solid currentColor;
}
.field-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-block: 8px;
  border-top: 1px solid var(--n-border-color);
  background: var(--n-color);
}
.change-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-inline-end: auto;
  font-size: 13px;
  color: var(--n-text-color-2);
}
.role-actions {
  padding-inline: 2px;
  border-color: var(--role-divider);
  background: var(--role-surface);
}
.role-actions .change-counts {
  display: inline-flex;
  gap: 6px;
}
.role-actions .change-summary {
  flex-wrap: wrap;
  column-gap: 16px;
}
.field-actions.changed {
  position: sticky;
  z-index: 4;
  bottom: 0;
}
/* Bound the two columns to the app's available height. Only rows and the tree scroll. */
@container role-page (min-width: 780px) {
  .daily :deep(> .n-card-content),
  .daily :deep(> .n-card-content > .n-spin-container),
  .daily :deep(> .n-card-content > .n-spin-container > .n-spin-content),
  .daily .permission-card :deep(> .n-card-content),
  .daily .tree-holder,
  .daily .tree-holder :deep(.n-spin-container),
  .daily .tree-holder :deep(.n-spin-content),
  .daily .field-workspace,
  .daily .editor-pane,
  .daily .editor-pane :deep(.field-editor),
  .daily .editor-pane :deep(.department-fields) {
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    min-height: 0;
  }
  .daily .permission-columns {
    align-items: stretch;
    flex: 1 1 0;
    min-height: 0;
    grid-template-rows: minmax(0, 1fr);
    margin: 10px 0 0;
  }
  .daily .permission-card {
    min-height: 0;
  }
  .daily .field-comparison,
  .daily .tree-holder :deep(.menu-scroll),
  .daily .editor-pane :deep(.matrix-viewport) {
    min-height: 0;
    flex: 1 1 0;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .daily .field-actions {
    flex: none;
    position: static;
    margin-top: 8px;
    padding: 10px 0 0;
  }
  .daily .editor-pane :deep(.field-editor),
  .daily .editor-pane :deep(.department-fields) {
    gap: 8px;
  }
}
@container role-page (max-width: 779px) {
  .role-actions .change-summary {
    justify-content: space-between;
    flex-basis: 100%;
  }
  .narrow-object {
    display: inline;
    font-weight: 400;
  }
  .menu-toggle {
    display: inline-flex;
    margin-inline-end: 8px;
  }
  .menu-folded {
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--n-color);
  }
  .menu-folded > :deep(.n-card-content) {
    display: none;
  }
  .permission-columns {
    gap: 8px;
  }
}
@container role-page (max-width: 440px) {
  .page-title h1 {
    order: 1;
    flex-basis: 100%;
  }
  .page-title {
    row-gap: 4px;
  }
}
</style>
