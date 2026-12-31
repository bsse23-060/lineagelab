import json
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import threading
import os
import shutil
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs): super().__init__(*args, directory=str(ROOT), **kwargs)
    def log_message(self, *args): pass

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}'
try:
    with sync_playwright() as p:
        chromium = os.getenv('CHROMIUM_PATH')
        browser = p.chromium.launch(executable_path=chromium, args=['--no-sandbox']) if chromium else p.chromium.launch(args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':1440,'height':1000}, accept_downloads=True)
        errors=[]
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url,wait_until='networkidle')
        expect(page.locator('[data-node="mart"] .rows')).to_have_text('11 rows')
        expect(page.locator('#alerts')).to_contain_text('1 unmatched')
        page.get_by_role('button',name='Column profile').click()
        expect(page.get_by_role('columnheader',name='Contract violations')).to_be_visible()
        page.get_by_role('button',name='Column lineage').click()
        expect(page.get_by_text('orders.quantity + orders.unit_price',exact=True)).to_be_visible()
        page.get_by_role('button',name='Row lineage').click()
        page.get_by_role('searchbox',name='Filter row lineage').fill('C-999')
        expect(page.locator('tbody tr')).to_have_count(1)
        expect(page.locator('tbody tr')).to_contain_text('unmatched')
        page.get_by_role('button',name='Quarantine').click()
        expect(page.get_by_role('columnheader',name='Retained record')).to_be_visible()
        expect(page.get_by_text('Duplicate key (first retained)').first).to_be_visible()
        page.get_by_role('combobox',name='Quarantine stage').select_option('Customers clean')
        page.get_by_role('searchbox',name='Filter quarantine').fill('duplicate')
        expect(page.locator('tbody tr')).to_have_count(1)
        with page.expect_download() as pending:
            page.locator('#export-quarantine').click()
        assert 'C-002' in Path(pending.value.path()).read_text() and 'O-103' not in Path(pending.value.path()).read_text()
        page.get_by_role('searchbox',name='Filter quarantine').fill('no such record')
        expect(page.locator('#export-quarantine')).to_be_disabled()
        page.get_by_role('searchbox',name='Filter quarantine').fill('')
        page.locator('[data-option="dedupe"]').uncheck()
        expect(page.locator('#export-quarantine')).to_be_disabled()
        expect(page.locator('#run-state')).to_contain_text('Settings changed')
        expect(page.locator('#export-report')).to_be_disabled()
        page.get_by_role('button',name='Data preview').click()
        expect(page.locator('#export-report')).to_be_disabled()
        page.get_by_role('button',name='Run pipeline').click()
        expect(page.locator('#alerts')).to_contain_text('Join blocked')
        expect(page.locator('#export-mart')).to_be_disabled()
        page.locator('[data-option="strictJoin"]').uncheck()
        page.locator('#run').click()
        expect(page.locator('#alerts')).to_contain_text('1 colliding customer key')
        expect(page.locator('#export-mart')).to_be_enabled()
        page.locator('#reset').click()
        expect(page.locator('[data-node="mart"] .rows')).to_have_text('11 rows')
        page.get_by_role('button',name='Data preview').click()
        page.get_by_role('searchbox',name='Filter preview').fill('C-999')
        expect(page.locator('tbody tr')).to_have_count(1)
        with page.expect_download() as pending:
            page.locator('#export-report').click()
        report = json.loads(Path(pending.value.path()).read_text())
        assert len(report['rowLineage'])==11 and any(r['customerRecord'] is None for r in report['rowLineage'])
        assert report['join']['outputRows']==11 and report['join']['unmatched']==1 and len(report['rejections'])==7
        with page.expect_download() as pending:
            page.locator('#export-mart').click()
        assert 'line_total,join_status' in Path(pending.value.path()).read_text()
        page.get_by_role('searchbox',name='Filter preview').fill('')
        if os.getenv('CAPTURE'):page.screenshot(path=str(ROOT/'docs/screenshot-desktop.png'),full_page=True)
        page.locator('#orders-file').set_input_files({'name':'malformed.csv','mimeType':'text/csv','buffer':b'id,x\n1'})
        expect(page.locator('#error')).to_contain_text('expected')
        expect(page.locator('#export-report')).to_be_enabled()
        page.locator('#orders-file').set_input_files({'name':'missing-columns.csv','mimeType':'text/csv','buffer':b'id,x\n1,2'})
        expect(page.locator('#error')).to_contain_text('Required columns missing')
        expect(page.locator('#error')).to_contain_text('Previous data was retained')
        expect(page.locator('#orders-name')).to_contain_text('orders.csv')
        expect(page.locator('[data-node="mart"] .rows')).to_have_text('11 rows')
        expect(page.locator('#export-report')).to_be_enabled()
        page.locator('#run').click()
        expect(page.locator('#error')).to_have_text('')
        expect(page.locator('[data-node="mart"] .rows')).to_have_text('11 rows')
        page.locator('#orders-file').set_input_files({'name':'decimal-orders.csv','mimeType':'text/csv','buffer':b'order_id,customer_id,order_date,quantity,unit_price,status\nI,C-999,2026-12-01,3,0.335,paid'})
        expect(page.locator('[data-node="mart"] .rows')).to_have_text('1 rows')
        with page.expect_download() as pending: page.locator('#export-mart').click()
        assert ',1.01,unmatched' in Path(pending.value.path()).read_text()
        page.locator('#orders-file').set_input_files({'name':'large-cent-orders.csv','mimeType':'text/csv','buffer':b'order_id,customer_id,order_date,quantity,unit_price,status\nI,C-999,2026-12-01,1,90071992547409.82,paid\nJ,C-999,2026-12-01,1,90071992547409.90,paid'})
        expect(page.locator('[data-node="mart"] .rows')).to_have_text('2 rows')
        expect(page.locator('#alerts')).to_contain_text('1 line total(s) unavailable')
        expect(page.locator('#alerts .alert')).not_to_have_class('alert ok')
        with page.expect_download() as pending: page.locator('#export-mart').click()
        import csv
        with Path(pending.value.path()).open(newline='') as f:
            assert [r['line_total'] for r in csv.DictReader(f)] == ['', '90071992547409.9']
        many = 'order_id,customer_id,order_date,quantity,unit_price,status\n' + '\n'.join(f'R-{i},C-999,2026-12-01,0,1,paid' for i in range(237))
        page.locator('#orders-file').set_input_files({'name':'many-rejects.csv','mimeType':'text/csv','buffer':many.encode()})
        page.get_by_role('button',name='Quarantine').click()
        page.get_by_role('combobox',name='Quarantine stage').select_option('Orders clean')
        expect(page.locator('tbody tr')).to_have_count(100)
        with page.expect_download() as pending: page.locator('#export-quarantine').click()
        assert len(Path(pending.value.path()).read_text().splitlines())==238
        mobile=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
        mobile.goto(url,wait_until='networkidle')
        expect(mobile.locator('[data-node="mart"] .rows')).to_have_text('11 rows')
        assert mobile.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if os.getenv('CAPTURE'):mobile.screenshot(path=str(ROOT/'docs/screenshot-mobile.png'),full_page=True)
        assert not errors,errors
        browser.close()
        print('PASS: sample pipeline, profile, lineage, quarantine, fanout guard, exports, filtering, malformed upload, mobile layout')
finally:
    server.shutdown()
