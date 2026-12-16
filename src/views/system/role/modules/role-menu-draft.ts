import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import { fetchGetMenuTree, fetchGetRoleMenuList, fetchUpdateRoleMenu } from '@/service/api';
import { completeTreeIds } from '@/hooks/business/relation-tree';

type Node = Api.SystemManage.MenuTree;

export function useRoleMenuDraft(context: () => string, roleId: () => string) {
  const tree = shallowRef<Node[]>([]);
  const original = shallowRef(new Set<string>());
  const checked = shallowRef(new Set<string>());
  const loaded = shallowRef(false);
  const loading = shallowRef(false);
  const saving = shallowRef(false);
  const index = new Map<string, { node: Node; parent?: string }>();
  let generation = 0;
  const dirty = computed(
    () => checked.value.size !== original.value.size || [...checked.value].some(id => !original.value.has(id))
  );
  const states = computed(() => {
    const result = new Map<string, { any: boolean; all: boolean }>();
    function visit(node: Node): { any: boolean; all: boolean } {
      const children = (node.children ?? []).map(visit);
      const own = checked.value.has(node.id);
      const state = { any: own || children.some(c => c.any), all: own && children.every(c => c.all) };
      result.set(node.id, state);
      return state;
    }
    tree.value.forEach(visit);
    return result;
  });
  async function load() {
    const token = ++generation;
    index.clear();
    tree.value = [];
    original.value = new Set();
    checked.value = new Set();
    loaded.value = false;
    saving.value = false;
    loading.value = Boolean(context());
    if (!loading.value) return;
    try {
      const [menus, grants] = await Promise.all([fetchGetMenuTree(), fetchGetRoleMenuList(roleId())]);
      if (generation !== token || menus.error || grants.error || !menus.data || !Array.isArray(grants.data)) return;
      const ids = completeTreeIds(menus.data);
      if (!ids || new Set(grants.data).size !== grants.data.length || grants.data.some(id => !ids.has(id))) return;
      function register(node: Node, parent?: string) {
        index.set(node.id, { node, parent });
        node.children?.forEach(child => register(child, node.id));
      }
      menus.data.forEach(node => register(node));
      tree.value = menus.data;
      original.value = new Set(grants.data);
      checked.value = new Set(grants.data);
      loaded.value = true;
    } finally {
      if (token === generation) loading.value = false;
    }
  }
  function toggle(id: string, grant: boolean) {
    const entry = index.get(id);
    if (!context() || !loaded.value || saving.value || !entry) return;
    const next = new Set(checked.value);
    function change(node: Node) {
      if (grant) next.add(node.id);
      else next.delete(node.id);
      node.children?.forEach(change);
    }
    change(entry.node);
    function hasGrant(node: Node): boolean {
      return next.has(node.id) || Boolean(node.children?.some(hasGrant));
    }
    function unchanged(node: Node): boolean {
      return next.has(node.id) === original.value.has(node.id) && (node.children ?? []).every(unchanged);
    }
    let parent = entry.parent;
    while (parent) {
      const ancestor = index.get(parent)!;
      const children = ancestor.node.children ?? [];
      // A saved menu may be assigned independently of its buttons.
      const include = children.every(unchanged) ? original.value.has(parent) : children.some(hasGrant);
      if (include) {
        next.add(parent);
      } else next.delete(parent);
      parent = ancestor.parent;
    }
    checked.value = next;
  }
  const changes = computed(() => {
    if (!loaded.value) return [];
    return [...index.values()]
      .filter(({ node }) => checked.value.has(node.id) !== original.value.has(node.id))
      .map(({ node, parent }) => ({
        node,
        parent: parent ? index.get(parent)?.node : undefined,
        granted: checked.value.has(node.id)
      }));
  });
  function discard() {
    if (loaded.value && !saving.value) checked.value = new Set(original.value);
  }
  function accept() {
    original.value = new Set(checked.value);
  }
  async function save() {
    if (!context() || !loaded.value || saving.value || !dirty.value) return false;
    const token = generation;
    saving.value = true;
    try {
      const { error } = await fetchUpdateRoleMenu(roleId(), [...checked.value]);
      if (error || token !== generation) return false;
      accept();
      return true;
    } finally {
      if (token === generation) saving.value = false;
    }
  }
  watch(context, load, { immediate: true, flush: 'sync' });
  onScopeDispose(() => {
    generation++;
  });
  return {
    tree,
    original,
    checked,
    states,
    loaded,
    loading,
    saving,
    dirty,
    changes,
    discard,
    accept,
    toggle,
    save,
    load
  };
}
