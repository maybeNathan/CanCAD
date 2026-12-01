// E2E: toggle the orthographic camera (O key) and assert the scene camera is
// an OrthographicCamera; toggle back and assert it is Perspective again.
export default async (page) => {
  await page.evaluate(async () => {
    await window.__bf.placeNewShape('box');
  });
  await page.waitForTimeout(400);

  const isOrtho = () => page.evaluate(() => window.__bf.viewportScene.camera.isOrthographicCamera);

  if (await isOrtho()) throw new Error('Expected perspective camera initially');

  await page.keyboard.press('o');
  await page.waitForTimeout(300);
  if (!(await isOrtho())) throw new Error('Expected OrthographicCamera after pressing O');

  await page.keyboard.press('o');
  await page.waitForTimeout(300);
  if (await isOrtho()) throw new Error('Expected PerspectiveCamera after second O');
};
