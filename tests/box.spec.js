const { test, expect } = require('@playwright/test');
const { collectDialogs } = require('./helpers');

// The brownie recipe from the box-format example, as Gemini would return it
const BROWNIES = {
  title: 'Espresso Brownies',
  prep: ['Butter and flour an 8x8-in pan', 'Preheat oven to 350°F (170°C)'],
  ingredients: [
    '4 oz (115 g) unsalted butter',
    '1 cup (200 g) sugar',
    '1/4 tsp. (2.5 mL) vanilla extract',
    '1 shot (4 Tbs; 60 mL) fresh brewed espresso or very strong coffee',
    '2 large (100 g) eggs',
    '1/2 cup (80 g) all-purpose flour',
    '1/3 cup (80 g) Hershey\'s cocoa powder',
    '1/4 tsp. (1.3 g) baking soda',
    '1/4 tsp. (1.5 g) table salt'
  ],
  steps: [
    { action: 'melt', first: 1, last: 1 },
    { action: 'mix', first: 1, last: 4 },
    { action: 'mix', first: 1, last: 5 },
    { action: 'fold in', first: 1, last: 9 },
    { action: 'bake 350°F (170°C) 30 to 40 min', first: 1, last: 9 }
  ]
};

function geminiReply(recipe) {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(recipe) }] }, finishReason: 'STOP' }]
    })
  };
}

test.describe('Recipe Box page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/box.html');
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('geminiApiKey', 'test-key');
    });
    await page.reload();
  });

  test('shares the API key with Recipe Snap and opens on the recipe step', async ({ page }) => {
    await expect(page.locator('#apiKey')).toHaveValue('test-key');
    await expect(page.locator('#step2')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#step1')).toHaveClass(/collapsed/);
  });

  test('turns pasted text into a box with the right layout', async ({ page }) => {
    let request;
    await page.route('**/generativelanguage.googleapis.com/**', async route => {
      request = route.request().postDataJSON();
      await route.fulfill(geminiReply(BROWNIES));
    });

    await page.fill('#recipeText', 'Brownies: melt butter, mix in sugar...');
    await page.click('#extractBtn');

    await expect(page.locator('.recipe-box')).toBeVisible();
    await expect(page.locator('#step3')).not.toHaveClass(/collapsed/);

    // The pasted text went to Gemini
    expect(JSON.stringify(request.contents[0].parts)).toContain('Brownies: melt butter');

    await expect(page.locator('.box-title')).toHaveText('Espresso Brownies');
    await expect(page.locator('.box-prep')).toHaveCount(2);
    await expect(page.locator('.box-ingredient')).toHaveCount(9);
    await expect(page.locator('.box-step')).toHaveCount(5);

    // Each step sits one column right of the step before it
    const columns = await page.locator('.box-step').evaluateAll(cells =>
      cells.map(c => ({ text: c.textContent, col: c.style.gridColumn, row: c.style.gridRow })));
    expect(columns.map(c => c.col)).toEqual(['2 / 3', '3 / 4', '4 / 5', '5 / 6', '6 / 7']);
    // "mix" covers ingredients 1-4, i.e. grid rows 3-6 (after the two prep rows)
    expect(columns[1].row).toBe('3 / 7');
    // "bake" covers every ingredient
    expect(columns[4].row).toBe('3 / 12');

    // Prep rows span the whole width
    await expect(page.locator('.box-prep').first()).toHaveCSS('grid-column-start', '1');
    await expect(page.locator('.box-prep').first()).toHaveCSS('grid-column-end', '7');
  });

  test('each step sits right of the ones before it, even on separate ingredients', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply({
      title: '', prep: [], ingredients: ['a', 'b', 'c', 'd'],
      steps: [
        { action: 'melt', first: 1, last: 1 },
        { action: 'whisk', first: 3, last: 4 },
        { action: 'combine', first: 1, last: 4 }
      ]
    })));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    const columns = await page.locator('.box-step').evaluateAll(cells => cells.map(c => c.style.gridColumn));
    expect(columns).toEqual(['2 / 3', '3 / 4', '4 / 5']);
  });

  test('orders ingredients by use and leaves out measuring', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply({
      title: '', prep: [], ingredients: ['cereal', 'chips', 'butter', 'sugar'],
      steps: [
        { action: 'measure', first: 1, last: 1 },
        { action: 'microwave', first: 2, last: 3 },
        { action: 'pour over cereal', first: 1, last: 3 },
        { action: 'shake', first: 1, last: 4 }
      ]
    })));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    await expect(page.locator('.box-ingredient')).toHaveText(['chips', 'butter', 'cereal', 'sugar']);
    await expect(page.locator('.box-step')).toHaveText(['microwave', 'pour over cereal', 'shake']);
    const rows = await page.locator('.box-step').evaluateAll(cells => cells.map(c => c.style.gridRow));
    expect(rows).toEqual(['1 / 3', '1 / 4', '1 / 5']);
  });

  test('puts a side preparation next to the step that uses it', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply({
      title: '', prep: [], ingredients: ['butter', 'sugar', 'flour', 'salt'],
      steps: [
        { action: 'melt', first: 1, last: 1 },
        { action: 'whisk', first: 3, last: 4 },
        { action: 'cream', first: 1, last: 2 },
        { action: 'fold in', first: 1, last: 4 }
      ]
    })));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    await expect(page.locator('.box-step')).toHaveText(['melt', 'cream', 'whisk', 'fold in']);
    const columns = await page.locator('.box-step').evaluateAll(cells => cells.map(c => c.style.gridColumn));
    expect(columns).toEqual(['2 / 3', '3 / 4', '4 / 5', '5 / 6']);
  });

  test('accepts a text file upload and a photo, sending both', async ({ page }) => {
    let request;
    await page.route('**/generativelanguage.googleapis.com/**', async route => {
      request = route.request().postDataJSON();
      await route.fulfill(geminiReply(BROWNIES));
    });

    await page.setInputFiles('#fileInput', [
      { name: 'brownies.txt', mimeType: 'text/plain', buffer: Buffer.from('Brownies from a file') },
      { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake') }
    ]);
    await expect(page.locator('.preview-item')).toHaveCount(2);

    await page.click('#extractBtn');
    await expect(page.locator('.recipe-box')).toBeVisible();

    const parts = request.contents[0].parts;
    expect(JSON.stringify(parts)).toContain('Brownies from a file');
    expect(parts.some(p => p.inlineData?.mimeType === 'application/pdf')).toBe(true);
  });

  test('rejects unsupported files', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.setInputFiles('#fileInput', [
      { name: 'movie.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') }
    ]);
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toContain('movie.mp4');
    await expect(page.locator('.preview-item')).toHaveCount(0);
  });

  test('asks for input before calling Gemini', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.click('#extractBtn');
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toContain('paste a recipe or upload');
  });

  test('reports when no recipe is found', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.route('**/generativelanguage.googleapis.com/**', route =>
      route.fulfill(geminiReply({ title: '', prep: [], ingredients: [], steps: [] })));
    await page.fill('#recipeText', 'hello');
    await page.click('#extractBtn');
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toContain('No recipe was found');
  });

  test('clamps out-of-range steps instead of breaking', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply({
      title: 'T', prep: [], ingredients: ['a', 'b'],
      steps: [{ action: 'mix', first: 0, last: 99 }, { action: 'bake', first: 2, last: 1 }]
    })));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    const rows = await page.locator('.box-step').evaluateAll(cells => cells.map(c => c.style.gridRow));
    expect(rows).toEqual(['1 / 3', '1 / 3']);
  });

  test('editing the data redraws the box', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply(BROWNIES)));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    await expect(page.locator('.box-step')).toHaveCount(5);

    await page.locator('#editData .advanced-toggle').click();
    const edited = { ...BROWNIES, steps: [{ action: 'stir', first: 1, last: 9 }] };
    await page.fill('#recipeEditor', JSON.stringify(edited));
    await page.getByRole('button', { name: 'Update box' }).click();
    await expect(page.locator('.box-step')).toHaveCount(1);
    await expect(page.locator('.box-step')).toHaveText('stir');
  });

  test('downloads the box as a PNG', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply(BROWNIES)));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    await expect(page.locator('.recipe-box')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#downloadPngBtn')
    ]);
    expect(download.suggestedFilename()).toBe('espresso-brownies.png');
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    expect(bytes.length).toBeGreaterThan(5000);
  });

  test('Start New Recipe clears the input and the box', async ({ page }) => {
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill(geminiReply(BROWNIES)));
    await page.fill('#recipeText', 'x');
    await page.click('#extractBtn');
    await expect(page.locator('.recipe-box')).toBeVisible();
    await page.click('.btn-reset');
    await expect(page.locator('.recipe-box')).toHaveCount(0);
    await expect(page.locator('#recipeText')).toHaveValue('');
    await expect(page.locator('#step2')).not.toHaveClass(/collapsed/);
  });
});

test('the two pages link to each other', async ({ page }) => {
  await page.goto('/index.html');
  await page.getByRole('link', { name: /Recipe Box/ }).click();
  await expect(page).toHaveURL(/box\.html$/);
  await page.getByRole('link', { name: /Recipe Snap/ }).click();
  await expect(page).toHaveURL(/index\.html$/);
});
