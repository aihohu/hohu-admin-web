import { computed } from 'vue';
import { $t } from '@/locales';

export function useFieldLabel(fields: () => Api.FieldManagement.Field[] | undefined) {
  const keys = computed(() => new Map(fields()?.map(field => [field.fieldId, field.labelKey])));
  return (id: string) =>
    $t(keys.value.get(id) ?? `fieldPolicy.${id === 'title' ? 'data_title' : id.replaceAll('.', '_')}`);
}
