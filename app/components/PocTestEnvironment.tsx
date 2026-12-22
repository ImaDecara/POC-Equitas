'use client';

import { useEffect, useState } from 'react';

const entities = ['Client', 'ElementType', 'Element', 'ClientElementConfig', 'LogStatus', 'Log'];
const cases = ['Happy Path', 'Failure Without Fallback', 'Fallback Recovery', 'Session Retry Limit', 'Accumulated Errors'];

type Row = Record<string, unknown>;
type PocStatus = { initialized: boolean; counts?: Record<string, number> };
type PocExecution = { id: string; element: string; status: string; startedAt: string; details?: string };
type PocRunResult = { error?: string; message?: string; status?: string; caseId?: number; result?: string; failures?: number; rootId?: string; title?: string };

/** Original POC view recovered from dd13049, kept independent from the administrative UI. */
function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') {
    if (Array.isArray(value)) return value.map(display).join(', ');
    const row = value as Row;
    return String(row.Code ?? row.Name ?? row.code ?? row.name ?? row.Id ?? row.id ?? '—');
  }
  return String(value);
}

function asCode(value: unknown): string {
  return display(value) === '—' ? '' : display(value);
}

function isElementType(row: Row, type: string): boolean {
  return asCode(row.Type ?? row.type).toUpperCase() === type;
}

/** Keep the original service, integration and step structure together in the table. */
function orderElements(records: Row[]): Row[] {
  const indexed = records.map((row, index) => ({ row, index }));
  const name = (row: Row) => asCode(row.Code ?? row.Name ?? row.code ?? row.name);
  const order = (row: Row) => Number(row.Order ?? row.ExecutionOrder ?? row.executionOrder ?? 9999);
  const byOrder = (a: { row: Row; index: number }, b: { row: Row; index: number }) =>
    order(a.row) - order(b.row) || a.index - b.index;
  const roots = indexed.filter(item => isElementType(item.row, 'SERVICE')).sort(byOrder);
  const seen = new Set<number>();
  const output: Row[] = [];
  const add = (item: { row: Row; index: number }) => {
    if (seen.has(item.index)) return;
    seen.add(item.index);
    output.push(item.row);
    const parentName = name(item.row);
    indexed.filter(child => asCode(child.row.Parent ?? child.row.parent) === parentName)
      .sort(byOrder).forEach(add);
  };
  roots.forEach(add);
  indexed.filter(item => !seen.has(item.index)).sort(byOrder).forEach(add);
  return output;
}

const elementColumns = ['Name', 'Code', 'Type', 'Parent', 'Order', 'Fallback'];

export default function PocTestEnvironment() {
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<PocStatus | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [entity, setEntity] = useState('Element');
  const [executions, setExecutions] = useState<PocExecution[]>([]);
  const [selectedLogs, setSelectedLogs] = useState<Row[]>([]);
  const [message, setMessage] = useState('Ready');
  const [working, setWorking] = useState(false);
  const [last, setLast] = useState<PocRunResult | null>(null);

  async function get<T>(url: string): Promise<T> {
    const response = await fetch(url, { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw Error(body.error || 'Request failed');
    return body as T;
  }

  async function refresh() {
    try {
      const currentStatus = await get<PocStatus>('/api/poc?action=status');
      setStatus(currentStatus);
      if (currentStatus.initialized) {
        const history = await get<PocExecution[]>('/api/poc?action=executions');
        setExecutions(history);
        if (!history.length) { setSelectedLogs([]); setLast(null); }
        setRows(await get<Row[]>('/api/poc?action=entities&name=' + entity));
      } else {
        setRows([]); setExecutions([]); setSelectedLogs([]);
      }
    } catch (error) { setMessage(String(error)); }
  }

  // The recovered screen loads persisted POC data when the view opens.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (status?.initialized) get<Row[]>('/api/poc?action=entities&name=' + entity)
      .then(setRows).catch(error => setMessage(String(error)));
  }, [entity]);

  async function action(route: string, payload: object = {}) {
    setWorking(true);
    setMessage('Running ' + route + '...');
    try {
      const response = await fetch('/api/poc?action=' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-poc-token': token },
        body: JSON.stringify(payload),
      });
      const body = await response.json() as PocRunResult;
      if (!response.ok) throw Error(body.error || 'Request failed');
      setMessage(body.message || body.status || 'Completed');
      if (route === 'clear-logs') { setSelectedLogs([]); setLast(null); setExecutions([]); }
      if (route === 'run-case') {
        setLast(body);
        setMessage(`Case ${body.caseId}: ${body.result}, ${body.failures} failed attempts`);
        if (body.rootId) setSelectedLogs(await get('/api/poc?action=execution&id=' + body.rootId));
      }
      await refresh();
      if (route === 'run-case' && body.rootId) setSelectedLogs(await get('/api/poc?action=execution&id=' + body.rootId));
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setWorking(false); }
  }

  function remove() {
    if (window.confirm('Delete every POC table and all logs? This cannot be undone.')) {
      const confirmation = window.prompt('Type DELETE POC DATABASE to continue');
      if (confirmation === 'DELETE POC DATABASE') action('delete', { confirm: confirmation });
    }
  }

  async function selectExecution(id: string) {
    try { setSelectedLogs(await get('/api/poc?action=execution&id=' + id)); }
    catch (error) { setMessage(String(error)); }
  }

  const elementRecords = entity === 'Element' ? orderElements(rows) : rows.slice(0, 100);
  const columns = entity === 'Element' ? elementColumns : Object.keys(rows[0] ?? {});

  return <main className="poc-test-environment">
    <header className="poc-header">
      <div><div className="poc-eyebrow">WORKFLOW DESK TEST ENVIRONMENT</div><h1>EQUITAS <span>POC</span></h1><p>Database administration · Five scenarios · Persisted execution logs</p></div>
      <div className="poc-state">{status?.initialized ? '● Database initialized' : '○ Database not initialized'}</div>
    </header>

    <section className="poc-card">
      <div className="poc-section-title"><h2>Environment Controls</h2><span>Local POC only</span></div>
      <label className="poc-token">Admin token <input type="password" placeholder="POC_ADMIN_TOKEN" value={token} onChange={event => setToken(event.target.value)} /></label>
      <div className="poc-actions">
        <button disabled={working} onClick={() => action('initialize')}>Initialize Database</button>
        <button disabled={working} className="poc-danger" onClick={remove}>Delete Database</button>
        <button disabled={working} className="poc-neutral" onClick={() => { if (window.confirm('Remove all execution logs?')) action('clear-logs'); }}>Clear Execution Logs</button>
        <button disabled={working} className="poc-neutral" onClick={() => action('hop')}>Connect Apache Hop</button>
      </div>
      <p className="poc-feedback">{message}</p>
    </section>

    <section className="poc-card">
      <div className="poc-section-title"><h2>Database Entities</h2><span>Live PostgreSQL counts</span></div>
      <div className="poc-stats">{entities.map(name => <button key={name} className={entity === name ? 'poc-stat active' : 'poc-stat'} onClick={() => setEntity(name)}><b>{status?.counts?.[name] ?? '—'}</b><span>{name}</span></button>)}</div>
      <h3>{entity} Records</h3>
      <div className={entity === 'Element' ? 'poc-table-wrap poc-elements-table' : 'poc-table-wrap'}>
        <table>
          {entity === 'Element' && <colgroup><col /><col /><col /><col /><col /><col /></colgroup>}
          <thead><tr>{columns.map(key => <th key={key}>{key}</th>)}</tr></thead>
          <tbody>{elementRecords.map((row, index) => {
            const type = asCode(row.Type ?? row.type).toUpperCase();
            const indent = type === 'STEP' ? 26 : type === 'INTEGRATION' ? 13 : 0;
            return <tr key={asCode(row.Id ?? row.id) || index}>{columns.map(key => <td key={key} title={display(row[key])} className={key === 'Name' && type !== 'STEP' ? 'poc-node' : undefined} style={key === 'Name' ? { paddingLeft: 10 + indent } : undefined}>{key === 'Name' && indent ? <><span className="poc-indent">↳</span>{display(row[key])}</> : display(row[key])}</td>)}</tr>;
          })}</tbody>
        </table>
        {!rows.length && <p className="poc-empty">No records available</p>}
      </div>
    </section>

    <section className="poc-card">
      <div className="poc-section-title"><h2>Desk Test Execution</h2><span>Independent persisted runs</span></div>
      <div className="poc-cases">{cases.map((title, index) => <div className="poc-case" key={title}><div><span className="poc-eyebrow">CASE {index + 1}</span><strong>{title}</strong></div><button disabled={working || !status?.initialized} onClick={() => action('run-case', { caseId: index + 1 })}>Run Case</button></div>)}</div>
      {last && <div className="poc-result"><b>Latest run:</b> {last.title} · {last.result} · {last.failures} failed attempts. See Log Records and Execution Logs for persisted fields.</div>}
    </section>

    <section className="poc-card">
      <div className="poc-section-title"><h2>Execution Logs</h2><button className="poc-neutral" onClick={refresh}>Refresh</button></div>
      <div className="poc-history">{executions.map(execution => <button key={execution.id} onClick={() => selectExecution(execution.id)} className="poc-history-item"><span>{execution.details || execution.element}</span><b className={execution.status === 'SUCCESS' ? 'poc-ok' : 'poc-bad'}>{execution.status}</b><small>{execution.startedAt}</small></button>)}</div>
      {!executions.length && <p className="poc-empty">Run a case to see its persisted logs.</p>}
      {selectedLogs.length > 0 && <div className="poc-log-records"><h3>Persisted Log Records</h3><p>These are the actual Log fields. Rows are selected by execution time; there is no Log.Parent relation.</p><div className="poc-table-wrap"><table><thead><tr>{['Id', 'StartedAt', 'FinishedAt', 'Status', 'Element', 'Value'].map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{selectedLogs.map((row, index) => <tr key={String(row.Id ?? index)}>{['Id', 'StartedAt', 'FinishedAt', 'Status', 'Element', 'Value'].map(key => <td key={key}>{display(row[key])}</td>)}</tr>)}</tbody></table></div></div>}
    </section>
  </main>;
}
