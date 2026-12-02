"""Renders each mock frame in mocks.html to png/<id>.png. Run: python3 shoot.py"""
import asyncio, pathlib, sys
from playwright.async_api import async_playwright

here = pathlib.Path(__file__).parent.resolve()
CHROME = sys.argv[1] if len(sys.argv) > 1 else None

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch(executable_path=CHROME) if CHROME else await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
        await pg.goto((here / 'mocks.html').as_uri())
        await pg.wait_for_timeout(400)
        names = {'f01': '01-listing', 'f02': '02-create-connector', 'f03': '03-detail-configuration', 'f04': '04-download-zip',
                 'f05': '05-download-metrics', 'f06': '06-analytics-downloads', 'f07': '07-first-run-migration',
                 'f08': '08-mobile', 'f09': '09-ui-kit'}
        for fid, name in names.items():
            await pg.locator(f'#{fid}').screenshot(path=str(here / 'png' / f'{name}.png'))
            print('shot', name)
        await b.close()
asyncio.run(main())
