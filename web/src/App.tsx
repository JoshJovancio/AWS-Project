import { useEffect, useState, useCallback, FormEvent } from 'react';

type Availability = 'AVAILABLE' | 'BORROWED' | 'MAINTENANCE' | 'DAMAGED';

interface Equipment {
  equipmentId: string;
  equipmentName: string;
  category: string;
  brand: string;
  availability: Availability;
  borrowerName?: string | null;
  borrowerId?: string | null;
  borrowDate?: string | null;
  dueDate?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

interface HealthState {
  status: 'loading' | 'ok' | 'error';
  label: string;
}

const STATUSES: Availability[] = ['AVAILABLE', 'BORROWED', 'MAINTENANCE', 'DAMAGED'];

function toLocalDateTimeInput(value?: string | null, offsetDays = 0): string {
  const date = value ? new Date(value) : new Date(Date.now() + offsetDays * 86400000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDisplayDate(value?: string | null): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function App() {
  const [items, setItems] = useState<Equipment[]>([]);
  const [allCategories, setAllCategories] = useState<string[]>([]);
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    label: 'Checking API & RDS...',
  });
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [searchFilter, setSearchFilter] = useState<string>('');

  // Create form
  const [createForm, setCreateForm] = useState({
    equipmentId: '',
    equipmentName: '',
    category: '',
    brand: '',
  });

  // Borrow modal
  const [borrowTarget, setBorrowTarget] = useState<Equipment | null>(null);
  const [borrowForm, setBorrowForm] = useState({
    borrowerName: '',
    borrowerId: '',
    borrowDate: '',
    dueDate: '',
  });

  // Edit modal
  const [editTarget, setEditTarget] = useState<Equipment | null>(null);
  const [editForm, setEditForm] = useState({
    equipmentName: '',
    category: '',
    brand: '',
    availability: 'AVAILABLE' as Availability,
    borrowerName: '',
    borrowerId: '',
    borrowDate: '',
    dueDate: '',
  });

  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch('/health');
      const data = await res.json();
      if (res.ok && data.status === 'ok') {
        setHealth({ status: 'ok', label: 'API & RDS Connected' });
      } else {
        setHealth({ status: 'error', label: 'Database Disconnected' });
      }
    } catch {
      setHealth({ status: 'error', label: 'API Unreachable' });
    }
  }, []);

  const loadEquipment = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('availability', statusFilter);
      if (categoryFilter) params.set('category', categoryFilter);
      if (searchFilter.trim()) params.set('search', searchFilter.trim());

      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`/equipment${query}`);
      const data = await res.json();

      if (!res.ok) {
        setBanner({ type: 'error', message: data.error || 'Failed to load equipment' });
        return;
      }

      if (Array.isArray(data)) {
        setItems(data);
        if (!statusFilter && !categoryFilter && !searchFilter.trim()) {
          const cats = Array.from(new Set(data.map((i: Equipment) => i.category))).sort();
          setAllCategories(cats);
        }
      }
    } catch {
      setBanner({ type: 'error', message: 'Unable to reach /equipment API endpoint' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, searchFilter]);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    loadEquipment();
  }, [loadEquipment]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/equipment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createForm),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', message: data.error || 'Failed to register equipment' });
        return;
      }
      setCreateForm({ equipmentId: '', equipmentName: '', category: '', brand: '' });
      setBanner({ type: 'success', message: `Registered ${data.equipmentId} successfully.` });
      await loadEquipment();
    } catch {
      setBanner({ type: 'error', message: 'Network error while creating equipment.' });
    }
  };

  const openBorrowModal = (item: Equipment) => {
    setBanner(null);
    setBorrowTarget(item);
    setBorrowForm({
      borrowerName: '',
      borrowerId: '',
      borrowDate: toLocalDateTimeInput(null, 0),
      dueDate: toLocalDateTimeInput(null, 7),
    });
  };

  const handleBorrowSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!borrowTarget) return;
    setBanner(null);
    try {
      const res = await fetch(`/equipment/${encodeURIComponent(borrowTarget.equipmentId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          availability: 'BORROWED',
          borrowerName: borrowForm.borrowerName,
          borrowerId: borrowForm.borrowerId,
          borrowDate: borrowForm.borrowDate,
          dueDate: borrowForm.dueDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', message: data.error || 'Failed to assign borrower' });
        return;
      }
      setBorrowTarget(null);
      setBanner({ type: 'success', message: `Marked ${borrowTarget.equipmentId} as BORROWED.` });
      await loadEquipment();
    } catch {
      setBanner({ type: 'error', message: 'Network error while recording borrowing.' });
    }
  };

  const handleReturn = async (item: Equipment) => {
    setBanner(null);
    try {
      const res = await fetch(`/equipment/${encodeURIComponent(item.equipmentId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ availability: 'AVAILABLE' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', message: data.error || 'Failed to mark item as returned' });
        return;
      }
      setBanner({
        type: 'success',
        message: `${item.equipmentId} returned — status set to AVAILABLE and borrower cleared.`,
      });
      await loadEquipment();
    } catch {
      setBanner({ type: 'error', message: 'Network error while returning equipment.' });
    }
  };

  const openEditModal = (item: Equipment) => {
    setBanner(null);
    setEditTarget(item);
    setEditForm({
      equipmentName: item.equipmentName,
      category: item.category,
      brand: item.brand,
      availability: item.availability,
      borrowerName: item.borrowerName || '',
      borrowerId: item.borrowerId || '',
      borrowDate: item.borrowDate ? toLocalDateTimeInput(item.borrowDate) : toLocalDateTimeInput(null, 0),
      dueDate: item.dueDate ? toLocalDateTimeInput(item.dueDate) : toLocalDateTimeInput(null, 7),
    });
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setBanner(null);

    const payload: Record<string, unknown> = {
      equipmentName: editForm.equipmentName,
      category: editForm.category,
      brand: editForm.brand,
      availability: editForm.availability,
    };

    if (editForm.availability === 'BORROWED') {
      payload.borrowerName = editForm.borrowerName;
      payload.borrowerId = editForm.borrowerId;
      payload.borrowDate = editForm.borrowDate;
      payload.dueDate = editForm.dueDate;
    }

    try {
      const res = await fetch(`/equipment/${encodeURIComponent(editTarget.equipmentId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', message: data.error || 'Failed to update equipment' });
        return;
      }
      setEditTarget(null);
      setBanner({ type: 'success', message: `Updated ${editTarget.equipmentId}.` });
      await loadEquipment();
    } catch {
      setBanner({ type: 'error', message: 'Network error while updating equipment.' });
    }
  };

  const handleDelete = async (item: Equipment) => {
    if (!window.confirm(`Delete equipment ${item.equipmentId} (${item.equipmentName})?`)) {
      return;
    }
    setBanner(null);
    try {
      const res = await fetch(`/equipment/${encodeURIComponent(item.equipmentId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', message: data.error || 'Failed to delete equipment' });
        return;
      }
      setBanner({ type: 'success', message: `Deleted ${item.equipmentId}.` });
      await loadEquipment();
    } catch {
      setBanner({ type: 'error', message: 'Network error while deleting equipment.' });
    }
  };

  const counts = {
    total: items.length,
    AVAILABLE: items.filter((i) => i.availability === 'AVAILABLE').length,
    BORROWED: items.filter((i) => i.availability === 'BORROWED').length,
    MAINTENANCE: items.filter((i) => i.availability === 'MAINTENANCE').length,
    DAMAGED: items.filter((i) => i.availability === 'DAMAGED').length,
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div>
            <h1>University Equipment Management System</h1>
            <p>Administrator Dashboard — Inventory &amp; Borrowing Control</p>
          </div>
          <div className="health-group">
            <span className={`health-pill ${health.status === 'ok' ? 'ok' : health.status === 'error' ? 'err' : 'loading'}`}>
              <span className="dot" />
              {health.label}
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                checkHealth();
                loadEquipment();
              }}
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="container">
        {banner && (
          <div className={`alert ${banner.type}`} role="alert">
            <span>{banner.message}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        <section className="stats-grid" aria-label="Inventory summary">
          <div className="stat-card">
            <div className="stat-label">Total Shown</div>
            <div className="stat-value">{counts.total}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Available</div>
            <div className="stat-value" style={{ color: '#15803d' }}>{counts.AVAILABLE}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Borrowed</div>
            <div className="stat-value" style={{ color: '#1d4ed8' }}>{counts.BORROWED}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Maintenance</div>
            <div className="stat-value" style={{ color: '#b45309' }}>{counts.MAINTENANCE}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Damaged</div>
            <div className="stat-value" style={{ color: '#dc2626' }}>{counts.DAMAGED}</div>
          </div>
        </section>

        <section className="card">
          <h2>Register New Equipment</h2>
          <form onSubmit={handleCreate} className="form-grid">
            <div className="field">
              <label htmlFor="eq-id">Equipment ID</label>
              <input
                id="eq-id"
                placeholder="e.g. EQ-001"
                required
                value={createForm.equipmentId}
                onChange={(e) => setCreateForm({ ...createForm, equipmentId: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="eq-name">Equipment Name</label>
              <input
                id="eq-name"
                placeholder="e.g. Digital Oscilloscope"
                required
                value={createForm.equipmentName}
                onChange={(e) => setCreateForm({ ...createForm, equipmentName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="eq-cat">Category</label>
              <input
                id="eq-cat"
                placeholder="e.g. Lab Instruments"
                required
                value={createForm.category}
                onChange={(e) => setCreateForm({ ...createForm, category: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="eq-brand">Brand</label>
              <input
                id="eq-brand"
                placeholder="e.g. Tektronix"
                required
                value={createForm.brand}
                onChange={(e) => setCreateForm({ ...createForm, brand: e.target.value })}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              + Add Equipment
            </button>
          </form>
        </section>

        <section className="card">
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Equipment Inventory</h2>
            <div className="filters">
              <input
                type="search"
                placeholder="Search ID, name, brand, borrower..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
              />
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="">All Categories</option>
                {allCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              {(statusFilter || categoryFilter || searchFilter) && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setStatusFilter('');
                    setCategoryFilter('');
                    setSearchFilter('');
                  }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Equipment</th>
                  <th>Category</th>
                  <th>Brand</th>
                  <th>Status</th>
                  <th>Current Borrower</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty-state">Loading equipment records...</td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty-state">
                      No equipment records match the current view.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr key={item.equipmentId}>
                      <td><strong>{item.equipmentId}</strong></td>
                      <td>{item.equipmentName}</td>
                      <td>{item.category}</td>
                      <td>{item.brand}</td>
                      <td>
                        <span className={`badge badge-${item.availability}`}>
                          {item.availability}
                        </span>
                      </td>
                      <td>
                        {item.borrowerName ? (
                          <div className="borrower-meta">
                            <div>
                              <strong>{item.borrowerName}</strong>
                              {item.borrowerId ? ` (${item.borrowerId})` : ''}
                            </div>
                            <div className="borrower-dates">
                              {formatDisplayDate(item.borrowDate)} → Due {formatDisplayDate(item.dueDate)}
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>—</span>
                        )}
                      </td>
                      <td>
                        <div className="actions-cell">
                          {item.availability === 'AVAILABLE' && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openBorrowModal(item)}
                            >
                              Borrow
                            </button>
                          )}
                          {item.availability === 'BORROWED' && (
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              onClick={() => handleReturn(item)}
                            >
                              Return
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEditModal(item)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDelete(item)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Borrow Equipment Modal */}
      {borrowTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal">
            <h3>Assign Borrower</h3>
            <p className="modal-sub">
              {borrowTarget.equipmentId} — {borrowTarget.equipmentName}
            </p>
            <form onSubmit={handleBorrowSubmit} className="modal-fields">
              <div className="field">
                <label htmlFor="b-name">Borrower Name</label>
                <input
                  id="b-name"
                  required
                  placeholder="e.g. Budi Santoso"
                  value={borrowForm.borrowerName}
                  onChange={(e) => setBorrowForm({ ...borrowForm, borrowerName: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="b-id">Borrower ID (Student / Staff ID)</label>
                <input
                  id="b-id"
                  required
                  placeholder="e.g. 24/536680/TK/59554"
                  value={borrowForm.borrowerId}
                  onChange={(e) => setBorrowForm({ ...borrowForm, borrowerId: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="b-start">Borrow Date &amp; Time</label>
                <input
                  id="b-start"
                  type="datetime-local"
                  required
                  value={borrowForm.borrowDate}
                  onChange={(e) => setBorrowForm({ ...borrowForm, borrowDate: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="b-due">Due Date &amp; Time</label>
                <input
                  id="b-due"
                  type="datetime-local"
                  required
                  value={borrowForm.dueDate}
                  onChange={(e) => setBorrowForm({ ...borrowForm, dueDate: e.target.value })}
                />
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setBorrowTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Confirm Borrow
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Equipment Modal */}
      {editTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal">
            <h3>Edit Equipment ({editTarget.equipmentId})</h3>
            <p className="modal-sub">Update equipment details or availability status.</p>
            <form onSubmit={handleEditSubmit} className="modal-fields">
              <div className="field">
                <label htmlFor="e-name">Equipment Name</label>
                <input
                  id="e-name"
                  required
                  value={editForm.equipmentName}
                  onChange={(e) => setEditForm({ ...editForm, equipmentName: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="e-cat">Category</label>
                <input
                  id="e-cat"
                  required
                  value={editForm.category}
                  onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="e-brand">Brand</label>
                <input
                  id="e-brand"
                  required
                  value={editForm.brand}
                  onChange={(e) => setEditForm({ ...editForm, brand: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="e-status">Availability Status</label>
                <select
                  id="e-status"
                  value={editForm.availability}
                  onChange={(e) =>
                    setEditForm({ ...editForm, availability: e.target.value as Availability })
                  }
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              {editForm.availability === 'BORROWED' && (
                <>
                  <div className="field">
                    <label htmlFor="e-bname">Borrower Name</label>
                    <input
                      id="e-bname"
                      required
                      value={editForm.borrowerName}
                      onChange={(e) => setEditForm({ ...editForm, borrowerName: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="e-bid">Borrower ID</label>
                    <input
                      id="e-bid"
                      required
                      value={editForm.borrowerId}
                      onChange={(e) => setEditForm({ ...editForm, borrowerId: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="e-bdate">Borrow Date &amp; Time</label>
                    <input
                      id="e-bdate"
                      type="datetime-local"
                      required
                      value={editForm.borrowDate}
                      onChange={(e) => setEditForm({ ...editForm, borrowDate: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="e-ddate">Due Date &amp; Time</label>
                    <input
                      id="e-ddate"
                      type="datetime-local"
                      required
                      value={editForm.dueDate}
                      onChange={(e) => setEditForm({ ...editForm, dueDate: e.target.value })}
                    />
                  </div>
                </>
              )}

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
