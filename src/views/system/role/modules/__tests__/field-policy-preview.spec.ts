import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import FieldPolicyPreview from '../field-policy-preview.vue';
import { fieldPreviewRows } from '../field-preview-rows';

vi.mock('@/locales', () => ({
  $t: (key: string, args: Record<string, string> = {}) => [key, ...Object.values(args)].join(' ')
}));

type Policy = Api.FieldManagement.ListPolicy;
type Document = Api.FieldManagement.Document;
const imports = { read: ['nickname'], query: [], importCreate: ['nickname'], importUpdate: ['nickname'] };
const base: Policy = { mode: 'allow_selected', ...imports };
const document = {
  objectId: 'system.user',
  rules: [],
  listFields: imports,
  listPolicy: base,
  listAccesses: [
    { fieldId: 'nickname', access: { purpose: 'import', operation: 'create', use: '' } },
    { fieldId: 'nickname', access: { purpose: 'import', operation: 'update', use: '' } }
  ]
} as unknown as Document;
const preview = {
  previewDigest: 'bound',
  listMode: 'allow_selected',
  diff: [],
  changeCount: 0,
  sampleTruncated: false
} as unknown as Api.FieldManagement.Preview;
const render = (doc: Document, draft: Policy, result = preview) =>
  mount(FieldPolicyPreview, { props: { preview: result, document: doc, listPolicy: draft, rules: [] } });

describe('signed role field preview', () => {
  const read = { operation: 'read', purpose: 'management.read', use: '' };
  const exportAccess = { operation: 'export', purpose: 'export', use: '' };

  it('shows a department read change using the editor terms in the combined role review', () => {
    const before = { fieldId: 'phone', access: read, effect: 'allow', level: 'masked', maskId: 'phone' } as const;
    const after = { ...before, effect: 'deny' } as const;
    const page = mount(FieldPolicyPreview, {
      props: {
        grouped: true,
        document: { ...document, listFields: undefined, objectId: 'system.dept' },
        preview: { ...preview, diff: [{ fieldId: 'phone', access: read, before, after }], changeCount: 1 }
      }
    });
    try {
      const text = page.text();
      expect(text).not.toContain('fieldPolicy.abstractPreview');
      expect(text).toContain('fieldPolicy.matrixRead');
      expect(text).toContain('fieldPolicy.masked');
      expect(text).toContain('fieldPolicy.hidden');
    } finally {
      page.unmount();
    }
  });

  it('summarizes an individual export using the same mask ceiling as the editor', () => {
    const grant = {
      fieldId: 'user_email',
      access: exportAccess,
      effect: 'allow',
      level: 'plain',
      maskId: null
    } as const;
    const doc = {
      ...document,
      listFields: { read: [], query: [], export: [grant.fieldId] },
      listAccesses: [grant],
      listPolicy: null,
      maskedFields: { export: [grant.fieldId] },
      rules: [grant]
    };
    const page = mount(FieldPolicyPreview, {
      props: { document: doc, preview, listPolicy: null, rules: [{ ...grant, effect: 'deny' }] }
    });
    try {
      const text = page.get('[data-field-preview]').text();
      expect(text).toContain('fieldPolicy.masked');
      expect(text).toContain('fieldPolicy.matrixNoExport');
      expect(page.get('details').element.open).toBe(false);
    } finally {
      page.unmount();
    }
  });

  it('shows that adopting a former plaintext contact export will mask it', () => {
    const fieldId = 'user_phone';
    const old = {
      ...document,
      listPolicy: null,
      defaultMaskedRead: [],
      maskedFields: { read: [fieldId], export: [fieldId] },
      listFields: { read: [fieldId], query: [], export: [fieldId] },
      listAccesses: [read, exportAccess].map(access => ({ fieldId, access })),
      rules: [read, exportAccess].map(access => ({
        fieldId,
        access,
        effect: 'allow' as const,
        level: 'plain' as const,
        maskId: null
      }))
    };
    const selected = { mode: 'allow_selected' as const, read: [fieldId], query: [], export: [fieldId] };
    const rows = fieldPreviewRows(old, selected, []);
    expect(rows.filter(row => row.field === fieldId).map(row => [row.purpose, row.before.key, row.after.key])).toEqual([
      ['read', 'plain', 'masked'],
      ['export', 'plain', 'masked']
    ]);
  });

  it('keeps a mask-capable ordinary field plaintext and respects only its action-specific limit', () => {
    const fieldId = 'code';
    const fields = [
      {
        fieldId,
        maskId: 'code-mask',
        readCap: 'plain',
        choices: [
          { access: read, values: ['masked', 'plain'] },
          { access: exportAccess, values: ['masked'] }
        ]
      }
    ] as Api.FieldManagement.Field[];
    const empty = { mode: 'allow_selected' as const, read: [], query: [], export: [] };
    const old = {
      ...document,
      objectId: 'business.sample',
      listPolicy: empty,
      listFields: { read: [fieldId], query: [], export: [fieldId] }
    };
    const rows = fieldPreviewRows(old, { ...empty, read: [fieldId], export: [fieldId] }, [], fields);
    expect(rows.map(row => [row.purpose, row.after.key])).toEqual([
      ['read', 'allow'],
      ['export', 'masked']
    ]);
  });

  it('names reading and filtering the same way as the matrix columns', () => {
    const page = render(
      { ...document, listFields: { read: ['nickname'], query: ['nickname'] } },
      { ...base, read: [], query: ['nickname'] }
    );
    try {
      const summary = page.get('[data-field-preview]').text();
      expect(summary).toContain('fieldPolicy.matrixRead');
      expect(summary).toContain('fieldPolicy.matrixFilter');
    } finally {
      page.unmount();
    }
  });

  it('groups ordinary import changes into one field setting', () => {
    const page = render(document, { ...base, importCreate: [], importUpdate: [] });
    try {
      const summary = page.get('[data-field-preview]').text();
      expect(summary).toContain('fieldPolicy.nickname');
      expect(summary).toContain('fieldPolicy.import');
      expect(summary).toContain('fieldPolicy.allow');
      expect(summary).toContain('fieldPolicy.matrixExcluded');
      expect(summary).not.toContain('fieldPolicy.importCreate');
      expect(summary).not.toContain('fieldPolicy.importUpdate');
    } finally {
      page.unmount();
    }
  });

  it('discloses a newly permitted overwrite when the signed sample is truncated', () => {
    const original = { ...base, importUpdate: [] };
    const page = render({ ...document, listPolicy: original }, base, {
      ...preview,
      sampleTruncated: true,
      changeCount: 27
    });
    try {
      const summary = page.get('[data-field-preview]').text();
      expect(summary).toContain('fieldPolicy.previewPartial fieldPolicy.previewImportCreate');
      expect(summary).toContain('fieldPolicy.previewExpanded fieldPolicy.previewImportUpdate');
      expect(page.text()).toContain('fieldPolicy.samplesTruncated');
      expect(page.text()).toContain('27');
    } finally {
      page.unmount();
    }
  });

  it('uses prior individual rules for unadopted import fields and ignores functional gates', () => {
    const old = {
      ...document,
      listPolicy: { mode: 'restrict_selected', read: [], query: [] } as Policy,
      rules: [
        { ...document.listAccesses![0], effect: 'allow', level: 'plain', maskId: null } as Api.FieldManagement.Rule
      ],
      listActionGranted: false,
      actionGrants: { read: false, importCreate: false, importUpdate: false }
    };
    const page = render(old, { ...old.listPolicy, importCreate: [], importUpdate: [] });
    try {
      expect(page.get('[data-field-preview]').text()).toContain(
        'fieldPolicy.previewExpanded fieldPolicy.previewImportUpdate'
      );
    } finally {
      page.unmount();
    }
  });

  it('reports adoption even when all current fields keep the same permission', () => {
    const legacy = { ...base };
    delete legacy.importUpdate;
    const page = render({ ...document, listPolicy: legacy }, { ...base, importUpdate: [] });
    try {
      const summary = page.get('[data-field-preview]').text();
      expect(summary).toContain('fieldPolicy.previewLegacy');
      expect(summary).toContain('fieldPolicy.allow_selected');
    } finally {
      page.unmount();
    }
  });

  it('labels masked display and keeps editing allowed independently', () => {
    const masked = {
      ...document,
      sensitiveFields: ['user_phone'],
      defaultMaskedRead: ['user_phone'],
      listFields: { read: ['user_phone'], query: [] },
      listPolicy: { mode: 'allow_selected', read: [], query: [] } as Policy
    };
    const page = render(masked, { ...masked.listPolicy, read: ['user_phone'] });
    try {
      expect(page.get('[data-field-preview]').text()).toContain('fieldPolicy.masked');
    } finally {
      page.unmount();
    }
  });

  it('reads no synthetic field changes from menu or copy eligibility', () => {
    const page = render({ ...document, listActionGranted: false, copyFields: null }, structuredClone(base));
    try {
      expect(page.get('[data-field-preview]').text()).toContain('fieldPolicy.previewNoSettingChanges');
    } finally {
      page.unmount();
    }
  });
});
