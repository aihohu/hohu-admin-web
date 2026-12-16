declare namespace Api {
  namespace FieldManagement {
    type Access = { operation: string; purpose: string; use: string };
    type Rule = {
      fieldId: string;
      access: Access;
      effect: 'allow' | 'deny';
      level: 'plain' | 'masked';
      maskId: string | null;
    };
    type ChoiceValue = 'unset' | 'deny' | 'allow' | 'plain' | 'masked';
    type Choice = {
      access: Access;
      values: ChoiceValue[];
      safeRecommendation: boolean;
    };
    type Field = {
      labelKey?: App.I18n.I18nKey;
      fieldId: string;
      valueType: string;
      maskId: string | null;
      readCap: string;
      structural: boolean;
      bulkEligible: boolean;
      sources: { objectId: string; fieldId: string }[];
      choices: Choice[];
    };
    type EntryPurpose = 'read' | 'create' | 'update' | 'import' | 'export';
    type MenuEntry = { menuId: string; purpose: EntryPurpose };
    type Object = {
      menuEntries?: MenuEntry[];
      objectId: string;
      domainKind: string;
      scopeAdapter: string;
      fields: Field[];
    };
    type Capabilities = {
      view: boolean;
      edit: boolean;
      activate: boolean;
      freeze: boolean;
    };
    type Context = {
      saveEffective?: boolean;
      tenantManagement?: boolean;
      roleFieldSaveEnabled?: boolean;
      functionFieldDefaults?: boolean;
      departmentContactDefaults?: boolean;
      catalogDigest: string;
      headVersion: string;
      epoch: string;
      tenantId: string;
      activeManifestDigest: string | null;
      candidateManifestDigest: string | null;
      capabilities: Capabilities;
    };
    type Catalog = Context & {
      objects: Object[];
      nextCursor: string | null;
      actionCatalogDigest: string;
      complete: boolean;
    };
    type Role = {
      roleId: string;
      roleName?: string;
      roleCode?: string;
      dataScope?: string;
      status?: string;
    };
    type FieldSelections = {
      read: string[];
      query: string[];
      create?: string[];
      update?: string[];
      importCreate?: string[];
      importUpdate?: string[];
      importMatch?: string[];
      importRelations?: string[];
      export?: string[];
    };
    type ListPolicy = FieldSelections & {
      mode: 'restrict_selected' | 'allow_selected';
      sensitive?: Partial<FieldSelections>;
    };
    type Document = Context & {
      ruleFields?: Partial<Record<'read' | 'create' | 'update', string[]>>;
      maskedFields?: Partial<Record<'read' | 'export', string[]>>;
      departmentDefaults?: boolean;
      listPolicy?: ListPolicy | null;
      listFields?: FieldSelections;
      copyFields?: FieldSelections | null;
      listMenuIds?: string[];
      menuRequirements?: Partial<Record<keyof FieldSelections, string[][]>>;
      fieldMenuRequirements?: Partial<Record<keyof FieldSelections, Record<string, string[]>>>;
      actionMenuIds?: Partial<Record<keyof FieldSelections, string[]>>;
      listAccesses?: Pick<Rule, 'fieldId' | 'access'>[];
      sensitiveFields?: string[];
      defaultMaskedRead?: string[];
      listActionGranted?: boolean;
      actionGrants?: Partial<Record<keyof FieldSelections, boolean>>;
      unavailableFields?: Partial<FieldSelections>;
      listRemainder?: Rule[];
      role: Role;
      objectId: string;
      bindingVersion: string;
      revisionId: string | null;
      rules: Rule[];
    };
    type ManifestItem = {
      roleId: string;
      objectId: string;
      revisionId: string;
      rulesDigest: string;
    };
    type Manifest = Context & {
      candidateManifestId: string | null;
      readyUntil: string | null;
      objects: { objectId: string; mode: string }[];
      items: ManifestItem[];
      canActivate: boolean;
      canReady: boolean;
      activationBlockers: string[];
      rolloutState: string;
    };
    type Draft = {
      departmentDefaults?: boolean;
      catalogDigest: string;
      expectedVersion: string;
      expectedBindingVersion: string;
      rules: Rule[];
      listPolicy?: ListPolicy;
    };
    type MenuSelection = { before: string[]; after: string[] };
    type RolePermissions = {
      menu?: MenuSelection;
      expectedEpoch: string;
      requestId: string;
      reason: string;
      changes: (Draft & { objectId: string; previewDigest: string })[];
    };
    type ManifestDraft = { catalogDigest: string; expectedVersion: string };
    type Activation = ManifestDraft & {
      expectedEpoch: string;
      candidateManifestDigest: string;
      requestId: string;
      reason: string;
    };
    type Mutation = {
      previewDigest: string;
      reason: string;
      requestId: string;
    };
    type Preview = Context & {
      previewDigest: string;
      expiresAt: string;
      diff: {
        fieldId: string;
        access: Access;
        before: Rule | null;
        after: Rule | null;
      }[];
      changeCount: number;
      listMode?: ListPolicy['mode'];
      sampleTruncated: boolean;
      safeSamples: never[];
      items: ManifestItem[];
    };
    type Receipt = {
      headVersion: string;
      epoch: string;
      revisionId?: string;
      candidateManifestDigest: string | null;
      activeManifestDigest: string | null;
    };
    type RolePage = Context & { records: Role[]; nextCursor: string | null };
    type FieldUse = { fieldId: string; access: Access };
    type DefaultChange = FieldUse & {
      objectId: string;
      action: string | null;
      before: string;
      after: string;
    };
    type DefaultsRole = Role & {
      gainsEffectiveSave?: boolean;
      optionalContacts: string[];
      expandedCount: number;
      narrowedCount: number;
      changes: DefaultChange[];
      activeAllowlists: {
        objectId: string;
        revisionId: string;
        denied: FieldUse[];
        omitted: FieldUse[];
      }[];
      pending: {
        objectId: string;
        beforeRevisionId: string | null;
        afterRevisionId: string | null;
        changes: DefaultChange[];
      }[];
    };
    type ConfirmDefaults = {
      expectedVersion: string;
      expectedEpoch: string;
      stamp: string;
      review: string;
      confirmed: true;
      confirmEffectiveSave?: boolean;
      requestId: string;
      reason: string;
    };
    type DefaultsPage = Context & {
      review: string | null;
      stamp: string;
      records: DefaultsRole[];
      nextCursor: string | null;
    };
  }
}
