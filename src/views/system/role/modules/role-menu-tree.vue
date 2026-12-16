<script setup lang="ts">
import { computed, h, ref, watch } from 'vue';
import { NButton, NCheckbox, NInput, NTree, type TreeOption } from 'naive-ui';
import { $t, localizedText } from '@/locales';
import type { useRoleMenuDraft } from './role-menu-draft';

const props = defineProps<{
  menu: ReturnType<typeof useRoleMenuDraft>;
  objects: Api.FieldManagement.Object[];
  activeEntry: string;
  disabled: boolean;
}>();
const emit = defineEmits<{
  fields: [objectId: string, purpose: Api.FieldManagement.EntryPurpose, opener: HTMLElement];
}>();
const entries = computed(() => {
  const result = new Map<string, { objectId: string; purpose: Api.FieldManagement.EntryPurpose }>();
  for (const object of props.objects) {
    for (const entry of object.menuEntries ?? [])
      result.set(entry.menuId, { objectId: object.objectId, purpose: entry.purpose });
  }
  return result;
});
const treeOptions = computed(() => {
  function option(node: Api.SystemManage.MenuTree): TreeOption {
    return {
      ...node,
      isLeaf: !node.children?.length,
      children: node.children?.length ? node.children.map(option) : undefined
    };
  }
  return props.menu.tree.value.map(option);
});
const expandedKeys = defineModel<string[]>('expandedKeys');
const search = ref('');
const expanded = computed(() => {
  const ids = new Set<string>();
  function visit(nodes: Api.SystemManage.MenuTree[], parents: string[]) {
    for (const node of nodes) {
      if (entries.value.has(node.id)) {
        parents.forEach(id => ids.add(id));
      }
      if (node.children?.length) visit(node.children, [...parents, node.id]);
    }
  }
  visit(props.menu.tree.value, []);
  return [...ids];
});
const nodeLabel = (option: TreeOption) =>
  localizedText(String(option.label ?? ''), option.i18nKey as string | undefined);
const matches = (pattern: string, option: TreeOption) =>
  nodeLabel(option).toLowerCase().includes(pattern.trim().toLowerCase());
watch(
  () => props.activeEntry,
  entry => {
    if (entry && !(expandedKeys.value ?? expanded.value).includes(entry))
      expandedKeys.value = [...(expandedKeys.value ?? expanded.value), entry];
  }
);
function checkbox({ option }: { option: TreeOption }) {
  const id = String(option.id);
  const state = props.menu.states.value.get(id);
  return h(NCheckbox, {
    checked: state?.all ?? false,
    indeterminate: Boolean(state?.any && !state.all),
    disabled: props.disabled,
    'aria-label': nodeLabel(option),
    onClick: (event: MouseEvent) => event.stopPropagation(),
    'onUpdate:checked': (value: boolean) => props.menu.toggle(id, value)
  });
}
function fieldLink({ option }: { option: TreeOption }) {
  const id = String(option.id);
  const entry = entries.value.get(id);
  return entry
    ? h(
        NButton,
        {
          text: true,
          type: 'primary',
          size: 'small',
          disabled: props.disabled,
          'aria-label': nodeLabel(option) + ' · ' + $t('fieldPolicy.title'),
          'data-field-object': entry.objectId,
          'data-field-entry': id,
          'data-menu-label': nodeLabel(option),
          'aria-current': props.activeEntry === id ? 'true' : undefined,
          onClick: (event: MouseEvent) => {
            event.stopPropagation();
            emit('fields', entry.objectId, entry.purpose, event.currentTarget as HTMLElement);
          }
        },
        () => $t('fieldPolicy.fieldsLink')
      )
    : null;
}
</script>

<template>
  <NInput
    v-model:value="search"
    clearable
    size="small"
    class="mb-2"
    :placeholder="$t('fieldPolicy.searchMenus')"
    :input-props="{ 'aria-label': $t('fieldPolicy.searchMenus') }"
  />
  <div class="menu-scroll">
    <NTree
      :data="treeOptions"
      :expanded-keys="search.trim() ? undefined : (expandedKeys ?? expanded)"
      :pattern="search.trim()"
      :filter="matches"
      :show-irrelevant-nodes="false"
      key-field="id"
      :indent="14"
      :selectable="false"
      :render-label="({ option }) => h('span', { class: 'menu-label', title: nodeLabel(option) }, nodeLabel(option))"
      :render-prefix="checkbox"
      :render-suffix="fieldLink"
      show-line
      block-line
      expand-on-click
      :animated="false"
      @update:expanded-keys="
        (keys, _options, meta) => {
          if (!search.trim() && (meta.action === 'expand' || meta.action === 'collapse'))
            expandedKeys = keys.map(String);
        }
      "
    />
  </div>
</template>

<style scoped>
@container role-page (min-width: 780px) {
  .menu-scroll {
    margin-inline: -6px;
  }
}
.menu-scroll :deep(.n-tree-node-content__text) {
  min-width: 0;
}
.menu-scroll :deep(.menu-label) {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.menu-scroll :deep(.n-tree-node-content__suffix) {
  flex-shrink: 0;
}
</style>
