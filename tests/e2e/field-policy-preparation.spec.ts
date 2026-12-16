import { expect, test } from '@playwright/test';

test('real stopped installation: credentials, role permissions, candidate, manifest and logout', async ({
  page
}, testInfo) => {
  test.skip(
    !process.env.POLICY_PREPARATION_URL || !process.env.POLICY_PREPARATION_PASSWORD,
    'Requires an owned, stopped installation fixture.'
  );
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.goto('/system/role');
  await page.getByPlaceholder('请输入用户名', { exact: true }).fill('admin');
  await page.getByPlaceholder('请输入密码', { exact: true }).fill(process.env.POLICY_PREPARATION_PASSWORD!);
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await expect(page).toHaveURL(new URL('/system/role', process.env.POLICY_PREPARATION_URL).href);
  await expect(page.getByRole('button', { name: '退出准备会话' })).toBeVisible();
  await page.getByRole('button', { name: '权限配置', exact: true }).first().click();
  const panel = page.getByTestId('role-permissions');
  await expect(panel.getByRole('button', { name: '仅允许所选字段' })).toBeVisible();
  await expect(page.locator('.n-spin-body')).toHaveCount(0);
  await expect(page.getByText('fieldPolicy.system.user', { exact: true })).toHaveCount(0);
  for (const object of ['部门', '数据范围演示', '用户']) {
    await panel.locator('.permission-card').first().getByRole('button', { name: object, exact: true }).click();
    await expect(panel.locator('.field-title')).toContainText(object);
    await expect(page.locator('.n-spin-body')).toHaveCount(0);
    await expect(panel.locator('.field-card .matrix-viewport')).toHaveCount(1);
    await expect(panel.getByText('其他字段用途', { exact: true })).toHaveCount(0);
    await expect(panel.locator('[data-batch="on"]')).toBeVisible();
    await expect(page.getByText(/fieldPolicy\./)).toHaveCount(0);
    if (object !== '用户') {
      await page.screenshot({
        path: testInfo.outputPath(`object-${object}.png`),
        fullPage: true,
        animations: 'disabled'
      });
    }
  }
  await page.screenshot({ path: testInfo.outputPath('drawer-desktop.png'), fullPage: true, animations: 'disabled' });
  if (!(await panel.getByRole('button', { name: '仅允许所选字段' }).isVisible()))
    await panel.getByRole('button', { name: '展开', exact: true }).click();
  await panel.getByRole('button', { name: '仅允许所选字段' }).click();
  await panel.getByRole('button', { name: '从空白选择' }).click();
  await panel.getByRole('combobox', { name: '手机号 · 查看', exact: true }).selectOption('on');
  await panel.getByRole('button', { name: '返回角色列表' }).click();
  await expect(page.locator('.n-dialog')).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  const search = panel.locator('.field-card').getByPlaceholder('搜索字段');
  await search.fill('nickname');
  await panel.locator('[data-batch="on"]').click();
  const nickname = panel.locator('td[data-field="nickname"][data-purpose="read"] input');
  await expect(nickname).toBeChecked();
  await panel.locator('[data-batch="off"]').click();
  await expect(nickname).not.toBeChecked();
  await search.fill('');
  await expect(panel.getByRole('combobox', { name: '手机号 · 查看', exact: true })).toHaveValue('on');
  await panel.locator('.field-card').getByRole('button', { name: '预览变更', exact: true }).click();
  await expect(page.getByText('以下仅显示权限规则差异', { exact: false })).toBeVisible();
  await page.locator('textarea').fill('Browser candidate acceptance');
  const published = page.waitForResponse(
    response => response.url().endsWith('/revisions') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const saved = await published;
  expect(saved.status()).toBe(200);
  const submitted = saved.request().postDataJSON();
  expect(typeof submitted.expectedVersion).toBe('string');
  expect(submitted.listPolicy).toMatchObject({ mode: 'allow_selected', read: ['user_phone'], query: [] });
  expect((await saved.json()).data.activeManifestDigest).toBeNull();
  await expect(page.getByText('草稿已保存，请核对后生效。')).toBeVisible();
  await page.getByRole('button', { name: '查看发布范围', exact: true }).click();
  await page.locator('textarea').fill('Browser complete manifest acceptance');
  await page.getByRole('button', { name: '确认发布范围', exact: true }).click();
  const sealed = page.waitForResponse(
    response => response.url().endsWith('/manifests') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '确认', exact: true }).click();
  const response = await sealed;
  expect(response.status()).toBe(200);
  expect((await response.json()).data.activeManifestDigest).toBeNull();
  await expect(page.getByText('已确认范围，请检查生效条件。')).toBeVisible();
  await expect(page.locator('.n-dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '确认生效', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.locator('[data-batch="on"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('drawer-mobile.png'), fullPage: true, animations: 'disabled' });
  const buttons = await Promise.all(
    ['on', 'off'].map(name => panel.locator('[data-batch="' + name + '"]').boundingBox())
  );
  expect(buttons.every(Boolean)).toBe(true);
  expect(Math.max(...buttons.map(box => box!.y)) - Math.min(...buttons.map(box => box!.y))).toBeLessThan(4);
  await panel.getByRole('button', { name: '返回角色列表' }).click();
  await page.getByRole('button', { name: '退出准备会话', exact: true }).click();
  await expect(page.getByPlaceholder('请输入用户名', { exact: true })).toBeVisible();
  const stored = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } })
  );
  expect(stored).not.toContain('Browser candidate');
  expect(stored).not.toContain(process.env.POLICY_PREPARATION_PASSWORD!);
  expect(errors).toEqual([]);
});
