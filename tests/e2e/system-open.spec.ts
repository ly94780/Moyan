import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DocumentStore } from '../../src/main/store';

let application: ElectronApplication | undefined;
let page: Page;
let root: string;
let env: Record<string, string>;
let appExecutable: string;
const appEntry = path.resolve('.');
const executablePath = process.env.MOYAN_EXECUTABLE;
const appArguments = (files: string[]) => [...(executablePath ? [] : [appEntry]), ...files];

async function launch(files: string[] = []) {
  application = await electron.launch({
    executablePath,
    args: appArguments(files),
    cwd: root,
    env,
  });
  page = await application.firstWindow();
  await expect(page.locator('footer')).toContainText('墨页');
  appExecutable = await application.evaluate(() => process.execPath);
}

async function sendFiles(files: string[], cwd = root) {
  // Start a real second process with the same isolated userData. No app-event mocking.
  const child = spawn(appExecutable, appArguments(files), {
    cwd,
    env,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: 15000,
  });
  let error = '';
  child.stderr.on('data', (value: Buffer) => (error += value.toString()));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  expect(code, error.slice(-2000)).toBe(0);
}

async function expectSingleWindow() {
  expect(
    await application!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
  ).toBe(1);
  expect(application!.process().exitCode).toBeNull();
}

test.beforeEach(async () => {
  application = undefined;
  await mkdir('.runtime', { recursive: true });
  root = await mkdtemp(path.resolve('.runtime/system-open-'));
  env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  env.MOYAN_TEST_DATA = path.join(root, 'data');
});

test.afterEach(async () => {
  if (application && application.process().exitCode === null) {
    await application.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    });
    await application.close();
  }
  if (path.dirname(root) !== path.resolve('.runtime')) throw new Error('测试目录越界');
  await rm(root, { recursive: true, force: true });
});

test('重启恢复标签顺序和活动页，读取最新正文并跳过失效文件', async () => {
  const files = ['甲.md', '乙.md', '移走.md', '关闭.md'].map((name) => path.join(root, name));
  for (const file of files) await writeFile(file, '# ' + path.basename(file));
  await launch(files);
  await expect(page.getByRole('tab')).toHaveCount(4);
  await page.getByRole('button', { name: '关闭 关闭.md' }).click();
  await page.keyboard.press('Control+n');
  await expect(page.getByRole('tab', { name: '未命名.md' })).toBeVisible();
  await page.getByRole('tab', { name: '甲.md' }).click();
  await application!.close();
  await writeFile(files[0], '# 外部更新');
  await rm(files[2]);
  await launch();
  await expect(page.getByRole('tab')).toHaveText(['甲.md', '乙.md', '未命名.md']);
  await expect(page.getByRole('tab', { name: '甲.md' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('article h1')).toHaveText('外部更新');
  await expect(page.getByRole('status').filter({ hasText: '移走.md' })).toBeVisible();
  await application!.close();
  await launch([files[1]]);
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: '乙.md' })).toHaveAttribute('aria-selected', 'true');
});

test('会话与同文件草稿合并，退出放弃修改后恢复磁盘内容，关闭标签后保持关闭', async () => {
  const first = path.join(root, '保留.md');
  const second = path.join(root, '草稿.md');
  await writeFile(first, '# 保留');
  await writeFile(second, '# 磁盘');
  await launch([first, second]);
  await expect(page.getByRole('tab')).toHaveCount(2);
  await application!.close();
  const store = new DocumentStore(env.MOYAN_TEST_DATA);
  const file = await store.load(second);
  store.update(file.id, '# 恢复的修改', 1);
  await store.flushRecovery();
  await launch();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveText(['保留.md', '草稿.md']);
  await expect(page.getByRole('textbox', { name: 'Markdown 源码编辑器' })).toContainText(
    '恢复的修改',
  );
  await application!.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  await application!.close();
  await launch();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.locator('article h1')).toHaveText('磁盘');
  await expect(page.locator('footer')).toContainText('已保存');
  await page.getByRole('button', { name: '关闭 草稿.md' }).click();
  await page.getByRole('button', { name: '关闭 保留.md' }).click();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await application!.close();
  await launch();
  await expect(page.getByRole('button', { name: '新建文档', exact: true })).toBeEnabled();
  await expect(page.getByRole('tab')).toHaveCount(0);
});

test('原模式查找排版文字、循环定位及编辑源码', async () => {
  const file = path.join(root, '查找.md');
  await writeFile(file, '# [标题](https://example.org)\n\n正文**关键**词与正文关键词');
  await launch([file]);
  await expect(page.locator('article strong')).toHaveText('关键');
  await page.keyboard.press('Control+f');
  const bar = page.getByRole('search', { name: '阅读查找' });
  const input = bar.getByRole('textbox');
  await expect(input).toBeFocused();
  await input.fill('正文关键词');
  await expect(bar).toContainText('1 / 2');
  const selectedText = () =>
    page.evaluate(() => {
      const match = CSS.highlights.get('moyan-find');
      return match ? String([...match][0]) : '';
    });
  await expect.poll(selectedText).toBe('正文关键词');
  await input.press('Shift+Enter');
  await expect(bar).toContainText('2 / 2');
  await input.press('Enter');
  await expect(bar).toContainText('1 / 2');
  await input.fill('https://example.org');
  await expect(bar).toContainText('无匹配');
  await input.press('Escape');
  await expect(bar).toBeHidden();
  await expect(page.getByRole('region', { name: 'Markdown 编辑区' })).toBeHidden();
  await expect(page.locator('footer')).toContainText('已保存');
  for (const mode of ['编辑', '分屏']) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    await page.keyboard.press('Control+f');
    const search = page.locator('.cm-search input[name="search"]');
    await expect(search).toBeFocused();
    await search.fill('example.org');
    await search.press('Enter');
    await search.press('Escape');
    await expect(page.locator('footer')).toContainText('已保存');
  }
});

test('阅读与分屏按滚动位置跟随目录，支持上下滚动和标签切换', async () => {
  const file = path.join(root, '长文.md');
  const other = path.join(root, '短文.md');
  await writeFile(
    file,
    ['开头', '中段', '结尾']
      .map((name) => '## ' + name + '\n\n' + '一段正文。\n\n'.repeat(32))
      .join('\n'),
  );
  await writeFile(other, '# 另一篇');
  await launch([other, file]);
  const current = page.locator('nav [aria-current="location"]');
  const pane = page.locator('article').locator('..');
  for (const mode of ['阅读', '分屏']) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    await expect(current).toHaveText('开头');
    await page
      .locator('article h2')
      .nth(1)
      .evaluate((node) => node.scrollIntoView({ behavior: 'instant' }));
    await expect(current).toHaveText('中段');
    await pane.evaluate((node) => node.scrollTo(0, node.scrollHeight));
    await expect(current).toHaveText('结尾');
    await page.getByRole('tab', { name: '短文.md' }).click();
    await expect(current).toHaveText('另一篇');
    await page.getByRole('tab', { name: '长文.md' }).click();
    await expect(current).toHaveText('结尾');
    await pane.evaluate((node) => node.scrollTo(0, 0));
    await expect(current).toHaveText('开头');
  }
});

test('系统打开：首次启动读取中文空格路径及多个 Markdown 文件', async () => {
  const a = path.join(root, '中文 空格 #1.md');
  const b = path.join(root, '第二份.MARKDOWN');
  await writeFile(a, '# 中文文件\n\n正文甲');
  await writeFile(b, '# 第二份\n\n正文乙');
  await launch([path.basename(a), b]);
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.locator('article h1')).toHaveText('第二份');
  await page.getByRole('tab', { name: path.basename(a), exact: true }).click();
  await expect(page.locator('article')).toContainText('正文甲');
  await expect(page.locator('footer')).toContainText('已保存');
  await expectSingleWindow();
});

test('系统打开：已启动时复用进程、恢复最小化，重复打开保留修改和撤销', async () => {
  const a = path.join(root, '原文.md');
  const b = path.join(root, '新文档.markdown');
  await writeFile(a, '# 原文');
  await writeFile(b, '# 新文档');
  await launch([a]);
  await expect(page.getByRole('tab')).toHaveCount(1);
  const pid = await application!.evaluate(() => process.pid);
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Markdown 源码编辑器' });
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('，保留修改');
  await expect(page.locator('footer')).toContainText('未保存');
  await application!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  await sendFiles([b]);
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('tab', { name: path.basename(b), exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect
    .poll(() =>
      application!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()),
    )
    .toBe(false);
  await sendFiles([a.toUpperCase()]);
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(editor).toContainText('保留修改');
  await expect(page.locator('footer')).toContainText('未保存');
  await editor.click();
  await page.keyboard.press('Control+z');
  await expect(editor).not.toContainText('保留修改');
  await expect(page.locator('footer')).toContainText('已保存');
  expect(await readFile(a, 'utf8')).toBe('# 原文');
  expect(await application!.evaluate(() => process.pid)).toBe(pid);
  await expectSingleWindow();
});

test('系统打开：连续第二进程按各自工作目录转交文件，无文件仅激活窗口', async () => {
  await launch();
  const directories = ['目录甲', '目录乙'];
  for (const directory of directories) {
    await mkdir(path.join(root, directory));
    await writeFile(path.join(root, directory, '同名.md'), `# ${directory}`);
  }
  await Promise.all(
    directories.map((directory) => sendFiles(['同名.md'], path.join(root, directory))),
  );
  await expect(page.getByRole('tab')).toHaveCount(2);
  await sendFiles([]);
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.getByRole('tab').first().click();
  const first = await page.locator('article h1').textContent();
  await page.getByRole('tab').last().click();
  await expect(page.locator('article h1')).not.toHaveText(first!);
  await expectSingleWindow();
});

test('系统打开：等待草稿恢复，首启与第二进程请求均保留且不覆盖恢复内容', async () => {
  const a = path.join(root, '待恢复.md');
  const b = path.join(root, '外部打开.md');
  await writeFile(a, '# 磁盘原文');
  await writeFile(b, '# 外部打开');
  const store = new DocumentStore(env.MOYAN_TEST_DATA);
  await store.initialize();
  const draft = await store.load(a);
  store.update(draft.id, '# 草稿修改', 1);
  await store.flushRecovery();
  await launch([a]);
  await expect(page.getByRole('button', { name: '恢复草稿', exact: true })).toBeVisible();
  await sendFiles([b]);
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.getByRole('tab', { name: path.basename(a), exact: true }).click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown 源码编辑器' })).toContainText(
    '草稿修改',
  );
  await expect(page.locator('footer')).toContainText('未保存');
  expect(await readFile(a, 'utf8')).toBe('# 磁盘原文');
  await expectSingleWindow();
});

test('系统打开：设置期间排队，失败路径提示并保留当前内容，后续请求仍可打开', async () => {
  const a = path.join(root, '原文.md');
  const b = path.join(root, '之后打开.md');
  const missing = path.join(root, '不存在.md');
  await writeFile(a, '# 原文');
  await writeFile(b, '# 之后打开');
  await launch([a]);
  await expect(page.getByRole('tab')).toHaveCount(1);
  await page.getByRole('button', { name: '阅读与外观设置' }).click();
  await sendFiles([missing, b]);
  await expect(page.getByRole('tab')).toHaveCount(1);
  await page.getByRole('button', { name: '关闭设置' }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('status').filter({ hasText: '不存在.md' })).toContainText('已不存在');
  await sendFiles([a]);
  await expect(page.getByRole('tab', { name: path.basename(a), exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.locator('article h1')).toHaveText('原文');
  expect(await readFile(a, 'utf8')).toBe('# 原文');
  await expectSingleWindow();
});
