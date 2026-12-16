import { effectScope, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { useFieldPolicy } from '../field-policy-management';
import { FieldPolicyError } from '@/service/api/field-policy-contract';
import type { FieldPolicyRepository } from '@/service/api/field-policy-contract';

const context = {
  catalogDigest: 'catalog',
  headVersion: '1',
  epoch: '1',
  tenantId: '0',
  activeManifestDigest: null,
  candidateManifestDigest: null,
  capabilities: { view: true, edit: true, activate: false, freeze: false }
};
function repository() {
  return {
    catalog: vi.fn().mockResolvedValue({
      ...context,
      objects: [{ objectId: 'system.user', fields: [] }],
      complete: true,
      nextCursor: null
    }),
    object: vi.fn().mockResolvedValue({
      ...context,
      objectId: 'system.user',
      listFields: { read: ['nickname'], query: [] },
      role: { roleId: '201' },
      bindingVersion: '0',
      rules: []
    }),
    savePermissions: vi.fn(),
    manifest: vi.fn().mockResolvedValue({
      ...context,
      items: [],
      objects: [],
      canActivate: false,
      activationBlockers: ['FULL_SYSTEM_ACCEPTANCE_REQUIRED']
    }),
    preview: vi.fn().mockResolvedValue({
      ...context,
      previewDigest: 'signed',
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      diff: []
    }),
    publish: vi.fn().mockResolvedValue({ headVersion: '2' }),
    receipt: vi.fn().mockResolvedValue(null),
    roles: vi.fn(),
    previewDefaults: vi.fn(),
    confirmDefaults: vi.fn(),
    previewManifest: vi.fn(),
    build: vi.fn(),
    ready: vi.fn().mockResolvedValue({ headVersion: '2' }),
    activate: vi.fn().mockResolvedValue({ headVersion: '3' }),
    freeze: vi.fn()
  } satisfies FieldPolicyRepository;
}
function setup(repo = repository()) {
  const scope = effectScope();
  const role = shallowRef('201');
  const identity = shallowRef('tenant0/actor101');
  const model = scope.run(() => useFieldPolicy({ roleId: role, identity, repository: repo, maintenance: true }))!;
  return { model, repo, scope, role, identity };
}

describe('real policy management draft lifecycle', () => {
  it('discards the local policy and signed preview without writing or reloading', async () => {
    const { model, repo, scope } = setup();
    await model.load();
    model.setListPolicy({ mode: 'allow_selected', read: ['nickname'], query: [] });
    model.reason.value = 'review';
    await model.preview();
    expect(model.previewResult.value).toBeTruthy();
    model.discardChanges();
    expect(model.dirty.value).toBe(false);
    expect(model.listPolicy.value).toBeNull();
    expect(model.previewResult.value).toBeNull();
    expect(model.reason.value).toBe('');
    expect(repo.publish).not.toHaveBeenCalled();
    expect(repo.object).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it('edits a registered object by its returned purpose capability', async () => {
    const repo = repository();
    const id = 'inventory.product';
    repo.catalog.mockResolvedValue({
      ...context,
      complete: true,
      nextCursor: null,
      objects: [{ objectId: id, fields: [] }]
    });
    repo.object.mockResolvedValue({
      ...context,
      objectId: id,
      role: { roleId: '201' },
      bindingVersion: '0',
      rules: [],
      listFields: { read: ['cost'], query: [] }
    });
    const { model, scope } = setup(repo);
    await model.load(id);
    const policy = { mode: 'allow_selected' as const, read: ['cost'], query: [] };
    model.setListPolicy(policy);
    await model.preview();
    expect(repo.preview).toHaveBeenCalledWith(
      '201',
      id,
      expect.objectContaining({ listPolicy: policy }),
      expect.anything()
    );
    scope.stop();
  });
  it('restores the raw rules on cancel and only replaces exact accesses for the adopted purpose', async () => {
    const repo = repository();
    const selected = {
      fieldId: 'nickname',
      access: { operation: 'export', purpose: 'export', use: '' },
      effect: 'deny',
      level: 'plain',
      maskId: null
    } as Api.FieldManagement.Rule;
    const kept = { ...selected, access: { ...selected.access, use: 'other' } };
    const base = { mode: 'restrict_selected' as const, read: [], query: [] };
    repo.object.mockResolvedValue({
      ...context,
      objectId: 'system.user',
      role: { roleId: '201' },
      bindingVersion: '2',
      listFields: { read: ['nickname'], query: [], export: ['nickname'] },
      listPolicy: base,
      listAccesses: [selected],
      rules: [selected, kept]
    });
    const { model, scope } = setup(repo);
    await model.load();
    model.setListPolicy({ ...base, export: [] });
    await model.preview();
    expect(repo.preview).toHaveBeenCalledWith(
      '201',
      'system.user',
      expect.objectContaining({ rules: [kept], listPolicy: { ...base, export: [] } }),
      expect.anything()
    );
    model.discardChanges();
    expect(model.rules.value).toEqual([selected, kept]);
    expect(model.listPolicy.value).toEqual(base);
    expect(repo.publish).not.toHaveBeenCalled();
    scope.stop();
  });
  it('binds the chosen list mode to the same draft, preview and role identity', async () => {
    const { model, repo, scope, role } = setup();
    await model.load();
    const policy = {
      mode: 'allow_selected',
      read: ['nickname'],
      query: []
    } as const;
    model.setListPolicy({ ...policy, read: [...policy.read], query: [] });
    expect(model.dirty.value).toBe(true);
    await model.preview();
    expect(repo.preview.mock.calls[0][2]).toMatchObject({ listPolicy: policy });
    role.value = '202';
    expect(model.listPolicy.value).toBeNull();
    expect(model.previewResult.value).toBeNull();
    scope.stop();
  });

  it('sends separate qualified ready and activate commands for the exact tenant manifest', async () => {
    const { model, repo, scope } = setup();
    const state = {
      ...context,
      candidateManifestId: '9007199254740993',
      candidateManifestDigest: 'candidate',
      items: [],
      objects: [],
      capabilities: { ...context.capabilities, activate: true },
      canReady: true,
      canActivate: false,
      readyUntil: null,
      activationBlockers: []
    };
    repo.manifest.mockResolvedValue(state);
    await model.load();
    model.reason.value = 'ready full tenant';
    await model.readyManifest();
    expect(repo.ready).toHaveBeenCalledWith(
      '9007199254740993',
      expect.objectContaining({
        candidateManifestDigest: 'candidate',
        expectedVersion: '1',
        expectedEpoch: '1',
        reason: 'ready full tenant'
      })
    );
    expect(repo.activate).not.toHaveBeenCalled();
    repo.manifest.mockResolvedValue({
      ...state,
      canReady: false,
      canActivate: true,
      readyUntil: new Date(Date.now() + 300000).toISOString()
    });
    await model.load();
    model.reason.value = 'activate full tenant';
    expect(model.canActivate.value).toBe(true);
    await model.activateManifest();
    expect(repo.activate).toHaveBeenCalledWith(
      '9007199254740993',
      expect.objectContaining({
        candidateManifestDigest: 'candidate',
        catalogDigest: 'catalog',
        reason: 'activate full tenant'
      })
    );
    scope.stop();
  });
  it('expires readiness locally and never retries activation after an unknown commit', async () => {
    vi.useFakeTimers();
    const { model, repo, scope } = setup();
    try {
      repo.manifest.mockResolvedValue({
        ...context,
        candidateManifestId: '123',
        candidateManifestDigest: 'candidate',
        capabilities: { ...context.capabilities, activate: true },
        canReady: false,
        canActivate: true,
        readyUntil: new Date(Date.now() + 2000).toISOString(),
        items: [],
        objects: [],
        activationBlockers: []
      });
      await model.load();
      model.reason.value = 'approved';
      expect(model.canActivate.value).toBe(true);
      vi.advanceTimersByTime(3000);
      expect(model.canActivate.value).toBe(false);
      await model.activateManifest();
      expect(repo.activate).not.toHaveBeenCalled();
      repo.manifest.mockResolvedValue({
        ...context,
        candidateManifestId: '123',
        candidateManifestDigest: 'candidate',
        capabilities: { ...context.capabilities, activate: true },
        canReady: false,
        canActivate: true,
        readyUntil: new Date(Date.now() + 2000).toISOString(),
        items: [],
        objects: [],
        activationBlockers: []
      });
      await model.load();
      model.reason.value = 'approved';
      repo.activate.mockRejectedValue(new FieldPolicyError('AUTHORIZATION_COMMIT_UNKNOWN', 503));
      await model.activateManifest();
      expect(model.unknownRequest.value).toBeTruthy();
      await model.activateManifest();
      expect(repo.activate).toHaveBeenCalledTimes(1);
    } finally {
      scope.stop();
      vi.useRealTimers();
    }
  });
  it('loads all ten catalog objects without inheriting a grant for a new control object', async () => {
    const { model, repo, scope } = setup();
    const ids = [
      'system.user',
      'system.dict_type',
      'system.dict_data',
      'system.data_scope_demo',
      'system.role',
      'system.dept',
      'system.menu',
      'system.config',
      'system.setting',
      'job.definition'
    ];
    repo.catalog.mockResolvedValue({
      ...context,
      objects: ids.map(objectId => ({ objectId, fields: [] })),
      complete: true,
      nextCursor: null
    });
    await model.load();
    expect(model.catalog.value?.objects.map(object => object.objectId)).toEqual(ids);
    repo.object.mockResolvedValue({
      ...context,
      objectId: 'system.setting',
      role: { roleId: '201' },
      bindingVersion: '0',
      rules: []
    });
    await model.load('system.setting');
    expect(model.rules.value).toEqual([]);
    expect(model.manifest.value?.canActivate).toBe(false);
    scope.stop();
  });
  it('rechecks the directory and manifest when a target response advances the epoch', async () => {
    const { model, repo, scope } = setup();
    const page = {
      ...context,
      complete: true,
      nextCursor: null,
      objects: ['system.user', 'system.dept'].map(objectId => ({ objectId, fields: [] }))
    };
    repo.catalog.mockResolvedValue(page);
    await model.load();
    await model.preview();
    model.reason.value = 'old preview';
    repo.object.mockResolvedValue({
      ...context,
      epoch: '2',
      objectId: 'system.dept',
      role: { roleId: '201' },
      rules: []
    });
    repo.catalog.mockResolvedValue({ ...page, epoch: '2' });
    repo.manifest.mockResolvedValue({ ...context, epoch: '2', items: [] });
    await model.selectObject('system.dept');
    expect(model.document.value?.objectId).toBe('system.dept');
    expect(model.catalog.value?.epoch).toBe('2');
    expect(repo.catalog).toHaveBeenCalledTimes(2);
    expect(repo.manifest).toHaveBeenCalledTimes(2);
    expect(model.previewResult.value).toBeNull();
    expect(model.reason.value).toBe('');
    scope.stop();
  });

  it.each([{ tenantId: '71' }, { role: { roleId: '202' } }, { objectId: 'system.user' }])(
    'rejects a mismatched switch response and drops stale previews (%o)',
    async mismatch => {
      const { model, repo, scope } = setup();
      repo.catalog.mockResolvedValue({
        ...context,
        complete: true,
        objects: ['system.user', 'system.dept'].map(objectId => ({ objectId, fields: [] }))
      });
      await model.load();
      await model.preview();
      model.reason.value = 'old';
      repo.object.mockResolvedValue({
        ...context,
        role: { roleId: '201' },
        objectId: 'system.dept',
        rules: [],
        ...mismatch
      });
      await model.selectObject('system.dept');
      expect(model.reloadRequired.value).toBe(true);
      expect(model.editable.value).toBe(false);
      expect(model.previewResult.value).toBeNull();
      expect(model.canPublish.value).toBe(false);
      await model.publish();
      expect(repo.publish).not.toHaveBeenCalled();
      scope.stop();
    }
  );
  it('rejects a manifest returned for another tenant', async () => {
    const { model, repo, scope } = setup();
    repo.manifest.mockResolvedValue({ ...context, tenantId: '1' });
    await model.load();
    expect(model.reloadRequired.value).toBe(true);
    expect(model.document.value).toBeNull();
    scope.stop();
  });
  it('rejects incomplete catalog and does not offer edits', async () => {
    const { model, repo, scope } = setup();
    repo.catalog.mockResolvedValue({
      ...context,
      objects: [],
      complete: false,
      nextCursor: null
    });
    await model.load();
    expect(model.editable.value).toBe(false);
    expect(repo.object).not.toHaveBeenCalled();
    scope.stop();
  });
  it('expires preview and supports undo without retaining a preview', async () => {
    vi.useFakeTimers();
    const { model, scope } = setup();
    await model.load();
    const rules: Api.FieldManagement.Rule[] = [
      {
        fieldId: 'name',
        access: { operation: 'read', purpose: 'management.read', use: '' },
        effect: 'deny',
        level: 'plain',
        maskId: null
      }
    ];
    model.setRules(rules);
    expect(model.dirty.value).toBe(true);
    model.undo();
    expect(model.dirty.value).toBe(false);
    await model.preview();
    model.reason.value = 'review';
    vi.advanceTimersByTime(300001);
    expect(model.canPublish.value).toBe(false);
    expect(await model.publish()).toBe(false);
    scope.stop();
    vi.useRealTimers();
  });
  it('seals only a clean server manifest and reloads confirmed writes', async () => {
    const { model, repo, scope } = setup();
    await model.load();
    repo.previewManifest.mockResolvedValue({
      ...context,
      previewDigest: 'signed',
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      items: []
    });
    repo.build.mockResolvedValue({ headVersion: '2' });
    await model.reviewManifest();
    model.reason.value = 'seal';
    expect(await model.buildManifest()).toBe(true);
    expect(repo.build).toHaveBeenCalledTimes(1);
    expect(model.manifestPreview.value).toBeNull();
    scope.stop();
  });
  it('resolves an unknown receipt without replaying the mutation', async () => {
    const { model, repo, scope } = setup();
    await model.load();
    await model.preview();
    model.reason.value = 'save';
    repo.publish.mockRejectedValue(new FieldPolicyError('FIELD_POLICY_UNAVAILABLE', 0));
    await model.publish();
    await model.load();
    expect(repo.catalog).toHaveBeenCalledTimes(1);
    repo.receipt.mockResolvedValue({ headVersion: '2' });
    await model.checkReceipt();
    expect(model.unknownRequest.value).toBe('');
    expect(repo.publish).toHaveBeenCalledTimes(1);
    scope.stop();
  });
  it('invalidates preview on edits and clears on identity change', async () => {
    const { model, identity, scope } = setup();
    await model.load();
    await model.preview();
    model.reason.value = 'change';
    expect(model.canPublish.value).toBe(true);
    model.setRules([
      {
        fieldId: 'name',
        access: { operation: 'read', purpose: 'management.read', use: '' },
        effect: 'deny',
        level: 'plain',
        maskId: null
      }
    ]);
    expect(model.previewResult.value).toBeNull();
    identity.value = 'tenant1/actor202';
    expect(model.document.value).toBeNull();
    expect(model.rules.value).toEqual([]);
    scope.stop();
  });
  it('handles stale preview without automatically retrying publication', async () => {
    const { model, repo, scope } = setup();
    await model.load();
    await model.preview();
    model.reason.value = 'change';
    repo.publish.mockRejectedValue(new FieldPolicyError('FIELD_POLICY_PREVIEW_STALE', 409));
    await model.publish();
    expect(model.reloadRequired.value).toBe(true);
    expect(repo.publish).toHaveBeenCalledTimes(1);
    scope.stop();
  });
  it('keeps unknown outcome locked until a receipt is found', async () => {
    const { model, repo, scope } = setup();
    await model.load();
    await model.preview();
    model.reason.value = 'change';
    repo.publish.mockRejectedValue(new FieldPolicyError('AUTHORIZATION_COMMIT_UNKNOWN', 503));
    await model.publish();
    const request = model.unknownRequest.value;
    expect(request).toBeTruthy();
    await model.checkReceipt();
    expect(model.unknownRequest.value).toBe(request);
    expect(repo.publish).toHaveBeenCalledTimes(1);
    scope.stop();
  });
  it('ignores a response from an earlier role', async () => {
    const { model, repo, role, scope } = setup();
    let resolve!: (value: Api.FieldManagement.Catalog) => void;
    repo.catalog.mockImplementationOnce(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    const pending = model.load();
    role.value = 'other';
    resolve({
      ...context,
      objects: [],
      complete: true,
      nextCursor: null,
      actionCatalogDigest: ''
    });
    await pending;
    expect(model.document.value).toBeNull();
    scope.stop();
  });
});
