<script setup lang="ts">
import type { useFieldPolicy } from '@/hooks/business/field-policy-management';
import { $t, localizedText } from '@/locales';
import type { useRoleMenuDraft } from './role-menu-draft';
import FieldPolicyPreview from './field-policy-preview.vue';

defineProps<{
  menus: ReturnType<typeof useRoleMenuDraft>['changes']['value'];
  reviews: ReturnType<typeof useFieldPolicy>['reviews']['value'];
  catalog: Api.FieldManagement.Catalog | null;
}>();
const name = (node: Api.SystemManage.MenuTree) => localizedText(node.label, node.i18nKey);
</script>

<template>
  <section v-if="menus.length">
    <h3 tabindex="-1">{{ $t('page.system.role.menuAuth') }}</h3>
    <div v-for="{ node, parent, granted } in menus" :key="node.id" class="menu-change">
      <span>
        <template v-if="parent">{{ name(parent) }} /</template>
        {{ name(node) }}
      </span>
      <span>{{ $t(granted ? 'fieldPolicy.grantMenu' : 'fieldPolicy.removeMenu') }}</span>
    </div>
  </section>
  <section v-for="{ document: doc, data, proof } in reviews" :key="doc.objectId">
    <h3 tabindex="-1">{{ $t(`fieldPolicy.${doc.objectId.replaceAll('.', '_')}`) }}</h3>
    <FieldPolicyPreview
      grouped
      :preview="proof"
      :document="doc"
      :list-policy="data.listPolicy"
      :rules="data.rules"
      :fields="catalog?.objects.find(item => item.objectId === doc.objectId)?.fields"
    />
  </section>
</template>

<style scoped>
h3 {
  font-size: 15px;
  font-weight: 500;
  margin-bottom: 8px;
}
section + section {
  margin-top: 16px;
}
.menu-change {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--n-border-color);
}
</style>
