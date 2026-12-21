import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import type { Ref } from 'vue';
import { FieldPolicyError } from '@/service/api/field-policy-contract';
import type { FieldPolicyRepository } from '@/service/api/field-policy-contract';
import { fingerprint, ruleKey, selectionUse } from './field-policy-rules';

function sameVersion(a: Api.FieldManagement.Context, b: Api.FieldManagement.Context) {
  return (
    a.tenantId === b.tenantId &&
    a.catalogDigest === b.catalogDigest &&
    a.headVersion === b.headVersion &&
    a.epoch === b.epoch
  );
}

type RoleEdit = { document: Api.FieldManagement.Document; data: Api.FieldManagement.Draft };
type Review = RoleEdit & { proof: Api.FieldManagement.Preview };

export function useFieldPolicy(options: {
  roleId: Ref<string>;
  identity: Ref<string>;
  repository: FieldPolicyRepository;
  maintenance: boolean;
}) {
  const { repository: repo } = options;
  const document = shallowRef<Api.FieldManagement.Document | null>(null);
  const catalog = shallowRef<Api.FieldManagement.Catalog | null>(null);
  const manifest = shallowRef<Api.FieldManagement.Manifest | null>(null);
  const objectId = shallowRef('');
  const pendingObjectId = shallowRef('');
  const rules = shallowRef<Api.FieldManagement.Rule[]>([]);
  const listPolicy = shallowRef<Api.FieldManagement.ListPolicy | null>(null);
  const reason = shallowRef('');
  const busy = shallowRef(false);
  const reloadRequired = shallowRef(false);
  const unknownRequest = shallowRef('');
  const previewResult = shallowRef<Api.FieldManagement.Preview | null>(null);
  const manifestPreview = shallowRef<Api.FieldManagement.Preview | null>(null);
  const errorCode = shallowRef('');
  const history = shallowRef<Api.FieldManagement.Rule[][]>([]);
  let generation = 0;
  let abort = new AbortController();
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  const readyExpired = shallowRef(true);
  const stored = shallowRef<RoleEdit[]>([]);
  const reviews = shallowRef<Review[]>([]);
  const currentDirty = computed(() =>
    Boolean(
      document.value &&
      (fingerprint(rules.value) !== fingerprint(document.value.rules) ||
        JSON.stringify(listPolicy.value) !== JSON.stringify(document.value.listPolicy ?? null))
    )
  );
  // Only modified objects survive navigation. A fresh read must still agree with
  // their tenant, role, head, epoch and binding before an edit can be restored.
  const changes = computed<RoleEdit[]>(() => {
    const entries = stored.value.filter(edit => edit.document.objectId !== objectId.value);
    if (currentDirty.value && document.value) entries.push({ document: document.value, data: draft() });
    return entries;
  });
  const dirty = computed(() => changes.value.length > 0);
  const editable = computed(() =>
    Boolean(
      document.value?.capabilities.edit &&
      (options.maintenance || document.value.saveEffective === true) &&
      catalog.value?.complete &&
      !busy.value &&
      !reloadRequired.value &&
      !unknownRequest.value
    )
  );
  const canPublish = computed(() => Boolean(editable.value && previewResult.value && reason.value.trim()));
  const canReady = computed(() =>
    Boolean(
      editable.value &&
      !dirty.value &&
      manifest.value?.canReady &&
      manifest.value.candidateManifestId &&
      manifest.value.candidateManifestDigest &&
      reason.value.trim()
    )
  );
  const canActivate = computed(() =>
    Boolean(
      manifest.value?.canActivate &&
      manifest.value.capabilities.activate &&
      manifest.value.candidateManifestId &&
      manifest.value.candidateManifestDigest &&
      catalog.value?.complete &&
      !busy.value &&
      !dirty.value &&
      !reloadRequired.value &&
      !unknownRequest.value &&
      !readyExpired.value &&
      reason.value.trim()
    )
  );

  function clearPreview() {
    reviews.value = [];
    previewResult.value = null;
    manifestPreview.value = null;
    clearTimeout(expiry);
  }
  function invalidateRequest() {
    generation++;
    abort.abort();
    abort = new AbortController();
  }
  function reset() {
    invalidateRequest();
    pendingObjectId.value = '';
    stored.value = [];
    objectId.value = '';
    document.value = null;
    catalog.value = null;
    manifest.value = null;
    rules.value = [];
    listPolicy.value = null;
    reason.value = '';
    history.value = [];
    reloadRequired.value = false;
    unknownRequest.value = '';
    errorCode.value = '';
    busy.value = false;
    clearPreview();
    clearTimeout(readyTimer);
    readyExpired.value = true;
  }
  watch([options.roleId, options.identity], reset, { flush: 'sync' });
  onScopeDispose(reset);

  function reject(error: unknown, requestId = '') {
    const known = error instanceof FieldPolicyError ? error : new FieldPolicyError('FIELD_POLICY_UNAVAILABLE');
    errorCode.value = known.code;
    clearPreview();
    if (
      requestId &&
      (known.status === 0 || ['AUTHORIZATION_COMMIT_UNKNOWN', 'AUTHORIZATION_ROLLBACK_UNKNOWN'].includes(known.code))
    )
      unknownRequest.value = requestId;
    else reloadRequired.value = true;
  }

  async function readCatalog(signal: AbortSignal) {
    let page = await repo.catalog('0', signal);
    const objects = [...page.objects];
    let count = 1;
    while (page.nextCursor) {
      signal.throwIfAborted();
      if (++count > 64) throw new FieldPolicyError('FIELD_POLICY_CATALOG_CONFLICT', 409);
      const next = await repo.catalog(page.nextCursor, signal);
      if (!sameVersion(page, next) || next.actionCatalogDigest !== page.actionCatalogDigest)
        throw new FieldPolicyError('FIELD_POLICY_CATALOG_CONFLICT', 409);
      page = next;
      objects.push(...next.objects);
    }
    if (!page.complete || !objects.length) throw new FieldPolicyError('FIELD_POLICY_UNAVAILABLE', 503);
    return { ...page, objects };
  }

  async function load(
    selected = objectId.value || 'system.user',
    continuedReason = '',
    mode: 'reset' | 'navigate' | 'saved' = 'reset'
  ) {
    if (!options.roleId.value || !options.identity.value || unknownRequest.value) return false;
    const cached = mode === 'navigate' ? catalog.value : null;
    if (cached || mode === 'saved') {
      invalidateRequest();
      clearPreview();
      if (cached) pendingObjectId.value = selected;
    } else {
      reset();
    }
    const current = generation;
    const signal = abort.signal;
    const role = options.roleId.value;
    busy.value = true;
    try {
      let page = cached ?? (await readCatalog(signal));
      if (current !== generation) return false;
      const target = page.objects.some(o => o.objectId === selected) ? selected : page.objects[0].objectId;
      const value = await repo.object(role, target, signal);
      if (current !== generation) return false;
      if (value.role.roleId !== role || value.objectId !== target || value.tenantId !== page.tenantId)
        throw new FieldPolicyError('FIELD_POLICY_VERSION_CONFLICT', 409);
      const pending = cached && !options.maintenance ? changes.value : [];
      const restore = pending.find(edit => edit.document.objectId === target);
      if (
        pending.length &&
        (!sameVersion(page, value) ||
          !value.saveEffective ||
          !value.capabilities.edit ||
          (restore && restore.document.bindingVersion !== value.bindingVersion))
      ) {
        throw new FieldPolicyError('FIELD_POLICY_VERSION_CONFLICT', 409);
      }
      if (cached && !sameVersion(page, value)) page = await readCatalog(signal);
      if (current !== generation) return false;
      if (!sameVersion(page, value) || !page.objects.some(o => o.objectId === target))
        throw new FieldPolicyError('FIELD_POLICY_VERSION_CONFLICT', 409);

      let state = cached ? manifest.value : null;
      if (!options.maintenance || value.tenantManagement === false) state = null;
      else if (
        !state ||
        !sameVersion(state, value) ||
        state.candidateManifestDigest !== value.candidateManifestDigest ||
        state.activeManifestDigest !== value.activeManifestDigest ||
        document.value?.capabilities.activate !== value.capabilities.activate
      )
        state = await repo.manifest(signal);
      if (current !== generation) return false;
      if (state && !sameVersion(state, value)) throw new FieldPolicyError('FIELD_POLICY_VERSION_CONFLICT', 409);

      stored.value = pending.filter(edit => edit.document.objectId !== target);
      catalog.value = page;
      objectId.value = target;
      document.value = value;
      rules.value = structuredClone(restore?.data.rules ?? value.rules);
      listPolicy.value = structuredClone(restore?.data.listPolicy ?? value.listPolicy ?? null);
      manifest.value = state;
      history.value = [];
      reason.value = continuedReason;
      clearTimeout(readyTimer);
      const remaining = state?.readyUntil ? Date.parse(state.readyUntil) - Date.now() : 0;
      readyExpired.value = !Number.isFinite(remaining) || remaining <= 0;
      if (!readyExpired.value)
        readyTimer = setTimeout(() => {
          if (current === generation) readyExpired.value = true;
        }, remaining);
      return true;
    } catch (error) {
      if (current === generation) {
        if (!cached || options.maintenance || !dirty.value) reset();
        reject(error);
      }
      return false;
    } finally {
      if (current === generation) {
        pendingObjectId.value = '';
        busy.value = false;
      }
    }
  }

  function selectObject(target: string) {
    if (
      reloadRequired.value ||
      (busy.value && !pendingObjectId.value) ||
      !catalog.value?.objects.some(item => item.objectId === target)
    )
      return false;
    if (!pendingObjectId.value && target === objectId.value) return true;
    return load(target, '', 'navigate');
  }

  function setListPolicy(value: Api.FieldManagement.ListPolicy) {
    if (!editable.value || !document.value?.listFields || document.value.objectId !== objectId.value) return;
    const owned = new Set(
      document.value?.listAccesses
        ?.filter(rule => {
          const purpose = selectionUse(rule.access);
          return value[purpose] !== undefined && listPolicy.value?.[purpose] === undefined;
        })
        .map(ruleKey)
    );
    if (owned.size) {
      rules.value = rules.value.filter(rule => !owned.has(ruleKey(rule)));
      history.value = [];
    }
    listPolicy.value = structuredClone(value);
    clearPreview();
  }

  function setRules(value: Api.FieldManagement.Rule[]) {
    if (!editable.value || fingerprint(value) === fingerprint(rules.value)) return;
    history.value = [...history.value.slice(-9), rules.value];
    rules.value = structuredClone(value);
    clearPreview();
  }
  function discardChanges() {
    const value = document.value;
    if (!editable.value || !value) return;
    stored.value = [];
    rules.value = structuredClone(value.rules);
    listPolicy.value = structuredClone(value.listPolicy ?? null);
    reason.value = '';
    history.value = [];
    clearPreview();
  }
  function undo() {
    if (!editable.value || !history.value.length) return;
    rules.value = history.value[history.value.length - 1];
    history.value = history.value.slice(0, -1);
    clearPreview();
  }
  function draft(): Api.FieldManagement.Draft {
    const value = document.value!;
    return {
      catalogDigest: value.catalogDigest,
      expectedVersion: value.headVersion,
      expectedBindingVersion: value.bindingVersion,
      rules: rules.value,
      ...(value.departmentDefaults ? { departmentDefaults: true } : {}),
      ...(listPolicy.value ? { listPolicy: listPolicy.value } : {})
    };
  }
  async function preview() {
    if (!document.value || busy.value || reloadRequired.value || unknownRequest.value) return;
    const current = generation;
    busy.value = true;
    try {
      const result = await repo.preview(options.roleId.value, objectId.value, draft(), abort.signal);
      if (current !== generation) return;
      clearPreview();
      previewResult.value = result;
      expiry = setTimeout(clearPreview, Math.max(0, Date.parse(result.expiresAt) - Date.now()));
    } catch (error) {
      if (current === generation) reject(error);
    } finally {
      if (current === generation) busy.value = false;
    }
  }
  async function mutate(action: (requestId: string) => Promise<Api.FieldManagement.Receipt>) {
    const current = generation;
    const requestId = crypto.randomUUID();
    busy.value = true;
    try {
      await action(requestId);
      if (current !== generation) return false;
      // Keep the same editor and menu mounted during a direct save. Read a fresh
      // catalog and document before allowing another edit.
      return await load(objectId.value, reason.value, options.maintenance ? 'reset' : 'saved');
    } catch (error) {
      if (current === generation) reject(error, requestId);
      return false;
    } finally {
      if (current === generation) busy.value = false;
    }
  }
  async function reviewEffective() {
    if (options.maintenance || !editable.value || !dirty.value) return false;
    const current = generation;
    const role = options.roleId.value;
    const signal = abort.signal;
    const now = Date.now();
    if (reviews.value.length && reviews.value.every(item => Date.parse(item.proof.expiresAt) > now)) return true;
    busy.value = true;
    try {
      const entries: Review[] = [];
      for (const edit of changes.value) {
        const proof = await repo.preview(role, edit.document.objectId, edit.data, signal);
        if (current !== generation) return false;
        if (!proof?.previewDigest || !(Date.parse(proof.expiresAt) > Date.now()))
          throw new FieldPolicyError('FIELD_POLICY_VERSION_CONFLICT', 409);
        entries.push({ ...edit, proof });
      }
      reviews.value = entries;
      return true;
    } catch (error) {
      if (current === generation) reject(error);
      return false;
    } finally {
      if (current === generation) busy.value = false;
    }
  }

  async function saveEffective(summary: string, menu?: Api.FieldManagement.MenuSelection) {
    const current = generation;
    if (!(await reviewEffective()) || current !== generation || !editable.value || !reviews.value.length) return false;
    const role = options.roleId.value;
    const edits = reviews.value.map(({ document: source, data, proof }) => ({
      ...data,
      objectId: source.objectId,
      previewDigest: proof.previewDigest
    }));
    if (reviews.value.some(({ proof }) => !(Date.parse(proof.expiresAt) > Date.now()))) {
      clearPreview();
      return false;
    }
    if (!menu && edits.length === 1) {
      const { objectId: target, ...body } = edits[0];
      return mutate(requestId => repo.publish(role, target, { ...body, reason: summary, requestId }));
    }
    const expectedEpoch = document.value!.epoch;
    return mutate(requestId =>
      repo.savePermissions(role, {
        changes: edits,
        expectedEpoch,
        requestId,
        reason: summary,
        ...(menu ? { menu } : {})
      })
    );
  }
  async function publish() {
    if (!options.maintenance) return false;
    const value = previewResult.value;
    if (!canPublish.value || !value || Date.parse(value.expiresAt) <= Date.now()) {
      clearPreview();
      return false;
    }
    return mutate(requestId =>
      repo.publish(options.roleId.value, objectId.value, {
        ...draft(),
        previewDigest: value.previewDigest,
        reason: reason.value,
        requestId
      })
    );
  }
  async function reviewManifest() {
    if (!editable.value || dirty.value || !manifest.value) return;
    const current = generation;
    busy.value = true;
    try {
      const result = await repo.previewManifest({
        expectedVersion: manifest.value.headVersion,
        catalogDigest: manifest.value.catalogDigest
      });
      if (current !== generation) return;
      clearPreview();
      manifestPreview.value = result;
      expiry = setTimeout(clearPreview, Math.max(0, Date.parse(result.expiresAt) - Date.now()));
    } catch (error) {
      if (current === generation) reject(error);
    } finally {
      if (current === generation) busy.value = false;
    }
  }
  async function buildManifest() {
    const value = manifestPreview.value;
    if (!editable.value || dirty.value || !reason.value.trim() || !value || Date.parse(value.expiresAt) <= Date.now())
      return false;
    return mutate(requestId =>
      repo.build({
        expectedVersion: value.headVersion,
        catalogDigest: value.catalogDigest,
        previewDigest: value.previewDigest,
        reason: reason.value,
        requestId
      })
    );
  }
  async function freeze() {
    const value = document.value;
    if (
      !value?.capabilities.freeze ||
      busy.value ||
      reloadRequired.value ||
      unknownRequest.value ||
      !reason.value.trim()
    )
      return false;
    return mutate(requestId =>
      repo.freeze({
        expectedVersion: value.headVersion,
        expectedEpoch: value.epoch,
        objectId: objectId.value,
        reason: reason.value,
        requestId
      })
    );
  }
  async function confirmDefaults(stamp: string, review: string) {
    const current = manifest.value;
    if (
      !current?.capabilities.activate ||
      busy.value ||
      dirty.value ||
      reloadRequired.value ||
      unknownRequest.value ||
      !reason.value.trim() ||
      !review ||
      (current.functionFieldDefaults !== false &&
        current.departmentContactDefaults !== false &&
        current.roleFieldSaveEnabled !== false)
    )
      return false;
    return mutate(requestId =>
      repo.confirmDefaults({
        expectedVersion: current.headVersion,
        expectedEpoch: current.epoch,
        stamp,
        review,
        confirmed: true,
        ...(current.roleFieldSaveEnabled === false ? { confirmEffectiveSave: true } : {}),
        reason: reason.value,
        requestId
      })
    );
  }
  async function transitionManifest(operation: 'ready' | 'activate') {
    const value = manifest.value;
    if (
      !(operation === 'ready' ? canReady.value : canActivate.value) ||
      !value?.candidateManifestId ||
      !value.candidateManifestDigest
    )
      return false;
    if (operation === 'activate' && (!value.readyUntil || Date.parse(value.readyUntil) <= Date.now())) return false;
    return mutate(requestId =>
      repo[operation](value.candidateManifestId!, {
        catalogDigest: value.catalogDigest,
        expectedVersion: value.headVersion,
        expectedEpoch: value.epoch,
        candidateManifestDigest: value.candidateManifestDigest!,
        reason: reason.value,
        requestId
      })
    );
  }
  const readyManifest = () => transitionManifest('ready');
  const activateManifest = () => transitionManifest('activate');
  async function checkReceipt() {
    if (!unknownRequest.value || busy.value) return;
    const current = generation;
    busy.value = true;
    try {
      const result = await repo.receipt(unknownRequest.value);
      if (current === generation && result) {
        unknownRequest.value = '';
        await load();
      }
    } catch {
      /* An unavailable fact remains unknown; never execute the mutation again. */
    } finally {
      if (current === generation) busy.value = false;
    }
  }
  return {
    document,
    catalog,
    manifest,
    objectId,
    pendingObjectId,
    selectObject,
    rules,
    reason,
    busy,
    dirty,
    editable,
    reloadRequired,
    unknownRequest,
    previewResult,
    manifestPreview,
    errorCode,
    history,
    changes,
    reviews,
    reviewEffective,
    canPublish,
    canReady,
    canActivate,
    readyExpired,
    reset,
    load,
    setRules,
    listPolicy,
    setListPolicy,
    discardChanges,
    undo,
    preview,
    saveEffective,
    publish,
    reviewManifest,
    buildManifest,
    readyManifest,
    activateManifest,
    freeze,
    confirmDefaults,
    checkReceipt
  };
}
