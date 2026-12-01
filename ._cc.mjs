export default async (page) => {
  const info = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')];
    return cs.map((c, i) => ({
      i,
      w: c.width, h: c.height,
      rect: JSON.parse(JSON.stringify(c.getBoundingClientRect())),
      parent: c.parentElement?.className,
    }));
  });
  console.log(JSON.stringify(info, null, 1));
};
