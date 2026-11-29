import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  FileCheck2,
  FileImage,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'

type ClientStatus = 'pending' | 'approved' | 'rejected'
type AdminView = 'Overview' | 'Applications' | 'Clients'

type ClientRecord = {
  id: string
  first_name: string
  last_name: string
  full_name: string
  contact_number: string
  email: string
  address: string
  valid_id_url: string | null
  selfie_with_id_url: string | null
  status: ClientStatus
  created_at: string
}

type LoanRecord = {
  id: string
  client_id: string
  principal_amount: number
  interest_rate: number
  term_months: number
  purpose: string | null
  status: string
  created_at: string
  clients: ClientRecord
}

type FormValues = {
  firstName: string
  lastName: string
  phone: string
  email: string
  address: string
  amount: string
  term: string
  purpose: string
}

type DocumentLinks = {
  validId?: string
  selfie?: string
}

const initialForm: FormValues = {
  firstName: '',
  lastName: '',
  phone: '',
  email: '',
  address: '',
  amount: '',
  term: '',
  purpose: '',
}

const allowedIdTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const allowedSelfieTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxFileSize = 10 * 1024 * 1024

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function moneyToDecimal(value: string) {
  const normalized = value.trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('Enter an amount with no more than two decimal places.')
  }
  const [whole, fraction = ''] = normalized.split('.')
  return `${BigInt(whole).toString()}.${fraction.padEnd(2, '0')}`
}

function pesos(value: number | string) {
  const amount = Number(value)
  return `₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function initials(firstName: string, lastName: string) {
  return `${firstName.trim().charAt(0)}${lastName.trim().charAt(0)}`.toUpperCase()
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link className="brand" to="/" aria-label="Haven Lending home">
      <span className="brand-mark"><CircleDollarSign size={19} strokeWidth={1.8} /></span>
      {!compact && <span>Haven<span className="brand-light"> lending</span></span>}
    </Link>
  )
}

function StepIndicator({ step }: { step: number }) {
  const items = ['Your details', 'Verify identity', 'Loan request']
  return (
    <ol className="step-indicator" aria-label="Application progress">
      {items.map((item, index) => {
        const number = index + 1
        const complete = step > number
        return (
          <li className={step === number ? 'current' : complete ? 'complete' : ''} key={item}>
            <span className="step-number">{complete ? <Check size={14} /> : number}</span>
            <span className="step-label">{item}</span>
          </li>
        )
      })}
    </ol>
  )
}

function ClientGateway() {
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<FormValues>(initialForm)
  const [validId, setValidId] = useState<File | null>(null)
  const [selfie, setSelfie] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')

  const update = (key: keyof FormValues, value: string) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function chooseFile(file: File | undefined, kind: 'id' | 'selfie') {
    setError('')
    if (!file) {
      if (kind === 'id') setValidId(null)
      else setSelfie(null)
      return
    }

    const acceptedTypes = kind === 'id' ? allowedIdTypes : allowedSelfieTypes
    if (!acceptedTypes.includes(file.type)) {
      setError(kind === 'id' ? 'Choose a JPG, PNG, WEBP, or PDF for your ID.' : 'Choose a JPG, PNG, or WEBP selfie.')
      if (kind === 'id') setValidId(null)
      else setSelfie(null)
      return
    }
    if (file.size > maxFileSize) {
      setError('Each document must be smaller than 10 MB.')
      if (kind === 'id') setValidId(null)
      else setSelfie(null)
      return
    }
    if (kind === 'id') setValidId(file)
    else setSelfie(file)
  }

  async function submitApplication() {
    if (!supabase) {
      setError('Applications are temporarily unavailable. Please try again later.')
      return
    }
    if (!validId || !selfie || !consent) {
      setError('Upload your valid ID and selfie, then confirm the consent statement.')
      return
    }

    setSaving(true)
    setError('')
    const clientId = crypto.randomUUID()
    const extensionForType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    }
    const idPath = `${clientId}/valid-id.${extensionForType[validId.type]}`
    const selfiePath = `${clientId}/selfie.${extensionForType[selfie.type]}`

    try {
      const idUpload = await supabase.storage.from('loan-documents').upload(idPath, validId, { upsert: false })
      if (idUpload.error) throw idUpload.error

      const selfieUpload = await supabase.storage.from('loan-documents').upload(selfiePath, selfie, { upsert: false })
      if (selfieUpload.error) throw selfieUpload.error

      const application = await supabase.rpc('submit_loan_application', {
        p_client_id: clientId,
        p_first_name: form.firstName.trim(),
        p_last_name: form.lastName.trim(),
        p_contact_number: form.phone.trim(),
        p_email: form.email.trim(),
        p_address: form.address.trim(),
        p_valid_id_path: idPath,
        p_selfie_path: selfiePath,
        p_principal_amount: moneyToDecimal(form.amount),
        p_term_months: Number(form.term),
        p_purpose: form.purpose.trim(),
      })
      if (application.error) throw application.error
      setSubmitted(true)
    } catch (cause) {
      setError(getErrorMessage(cause, 'Unable to submit your application. Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (step === 2 && (!validId || !selfie || !consent)) {
      setError('Upload both documents and confirm the consent statement before continuing.')
      return
    }
    if (step < 3) {
      setError('')
      setStep((current) => current + 1)
      return
    }
    void submitApplication()
  }

  function startAgain() {
    setStep(1)
    setForm(initialForm)
    setValidId(null)
    setSelfie(null)
    setConsent(false)
    setSubmitted(false)
    setError('')
  }

  if (submitted) {
    return (
      <main className="client-shell">
        <header className="client-header"><Brand /><span className="secure-label"><LockKeyhole size={14} /> Secure application</span></header>
        <section className="confirmation">
          <span className="confirmation-icon"><CheckCircle2 size={32} /></span>
          <p className="eyebrow">Application received</p>
          <h1>Thank you, {form.firstName}.</h1>
          <p>Your application is with our lending team. We’ll contact you at <strong>{form.email}</strong> or <strong>{form.phone}</strong> after review.</p>
          <div className="confirmation-note"><Clock3 size={17} /><span>Most applications receive an update within one business day.</span></div>
          <button className="text-button" onClick={startAgain}>Start a new application <ChevronRight size={15} /></button>
        </section>
        <footer className="client-footer"><span>Haven Lending</span><span>Your information is handled securely and privately.</span></footer>
      </main>
    )
  }

  return (
    <main className="client-shell">
      <header className="client-header"><Brand /><span className="secure-label"><LockKeyhole size={14} /> Secure application</span></header>
      <section className="application-wrap">
        <aside className="application-intro">
          <div className="intro-content">
            <p className="eyebrow">A more thoughtful way to borrow</p>
            <h1>Make room for what matters.</h1>
            <p>Tell us a little about yourself and what you need. Our team will review your request and get back to you personally.</p>
            <div className="trust-list">
              <span><ShieldCheck size={17} /> Your documents stay private</span>
              <span><Clock3 size={17} /> A short, guided application</span>
              <span><Users size={17} /> A real person reviews every request</span>
            </div>
          </div>
          <div className="intro-caption"><span className="caption-dot" /> Here for your next chapter</div>
        </aside>

        <section className="application-form-wrap">
          <div className="application-heading">
            <div><p className="eyebrow">Personal loan application</p><h2>{step === 1 ? 'Let’s get to know you.' : step === 2 ? 'Verify your identity.' : 'Tell us what you need.'}</h2></div>
            <span className="step-count">0{step} <i>/</i> 03</span>
          </div>
          <StepIndicator step={step} />

          <form className="application-form" onSubmit={handleSubmit}>
            {step === 1 && (
              <div className="form-grid">
                <label className="field">First name<input required autoComplete="given-name" value={form.firstName} onChange={(event) => update('firstName', event.target.value)} placeholder="e.g. Alex" maxLength={80} /></label>
                <label className="field">Surname<input required autoComplete="family-name" value={form.lastName} onChange={(event) => update('lastName', event.target.value)} placeholder="e.g. Santos" maxLength={80} /></label>
                <label className="field">Contact number<input required autoComplete="tel" type="tel" value={form.phone} onChange={(event) => update('phone', event.target.value)} placeholder="+63 9XX XXX XXXX" maxLength={30} /></label>
                <label className="field">Email address<input required autoComplete="email" type="email" value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="you@example.com" maxLength={254} /></label>
                <label className="field field-wide">Home address<textarea required autoComplete="street-address" rows={3} value={form.address} onChange={(event) => update('address', event.target.value)} placeholder="House number, street, city, province" maxLength={500} /></label>
              </div>
            )}

            {step === 2 && (
              <div className="verification-content">
                <p className="form-intro">We use these documents only to verify your identity. Upload clear, readable files up to 10 MB each.</p>
                <div className="upload-grid">
                  <label className="upload-card">
                    <span className="upload-icon"><FileCheck2 size={20} /></span>
                    <span className="upload-title">Valid government ID <i>Required</i></span>
                    <span className="upload-description">{validId ? validId.name : 'JPG, PNG, WEBP, or PDF'}</span>
                    <input required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => chooseFile(event.target.files?.[0], 'id')} />
                    <span className="upload-action">{validId ? 'Choose a different file' : 'Choose file'}</span>
                  </label>
                  <label className="upload-card">
                    <span className="upload-icon"><FileImage size={20} /></span>
                    <span className="upload-title">Selfie with your ID <i>Required</i></span>
                    <span className="upload-description">{selfie ? selfie.name : 'JPG, PNG, or WEBP'}</span>
                    <input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseFile(event.target.files?.[0], 'selfie')} />
                    <span className="upload-action">{selfie ? 'Choose a different file' : 'Choose file'}</span>
                  </label>
                </div>
                <label className="consent"><input required type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>I confirm these documents belong to me and consent to their use for identity verification.</span></label>
                <p className="privacy-note"><LockKeyhole size={14} /> Documents are stored in a private folder and can only be viewed by authorized lending staff.</p>
              </div>
            )}

            {step === 3 && (
              <div className="form-grid">
                <label className="field">Amount requested<div className="amount-input"><span>₱</span><input required inputMode="decimal" type="number" min="1000" step="0.01" value={form.amount} onChange={(event) => update('amount', event.target.value)} placeholder="25,000.00" /></div></label>
                <label className="field">Repayment period<select required value={form.term} onChange={(event) => update('term', event.target.value)}><option value="" disabled>Select a term</option><option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="12">12 months</option></select></label>
                <label className="field field-wide">Purpose of loan<textarea required rows={4} value={form.purpose} onChange={(event) => update('purpose', event.target.value)} placeholder="A brief note about what the loan will help you with" maxLength={500} /></label>
                <div className="review-note"><ShieldCheck size={18} /><span>Submitting this request does not guarantee approval. Our team will contact you before any loan is finalized.</span></div>
              </div>
            )}

            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              {step > 1 ? <button className="button-secondary" type="button" onClick={() => { setError(''); setStep((current) => current - 1) }}><ArrowLeft size={16} /> Back</button> : <span className="form-assurance"><LockKeyhole size={14} /> Your details are protected</span>}
              <button className="button-primary" type="submit" disabled={saving}>{saving ? 'Submitting…' : step === 3 ? 'Submit application' : 'Continue'}{!saving && <ArrowRight size={16} />}</button>
            </div>
          </form>
        </section>
      </section>
      <footer className="client-footer"><span>© {new Date().getFullYear()} Haven Lending</span><Link to="/admin">Staff sign in <ChevronRight size={14} /></Link></footer>
    </main>
  )
}

function AdminSignIn({ onSignedIn, initialError = '' }: { onSignedIn: (session: Session) => void; initialError?: string }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(initialError)

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setSubmitting(true)
    setError('')
    const result = await supabase.auth.signInWithPassword({ email, password })
    if (result.error) {
      setError(result.error.message)
      setSubmitting(false)
      return
    }
    onSignedIn(result.data.session)
    setSubmitting(false)
  }

  return (
    <main className="admin-auth-shell">
      <header className="client-header"><Brand /><Link to="/">Back to application <ChevronRight size={14} /></Link></header>
      <section className="auth-card">
        <span className="auth-icon"><LockKeyhole size={20} /></span>
        <p className="eyebrow">Haven team</p>
        <h1>Welcome back.</h1>
        <p className="auth-description">Sign in with your staff account to review applications and client documents.</p>
        <form onSubmit={signIn}>
          <label className="field">Work email<input required autoComplete="username" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" /></label>
          <label className="field">Password<input required autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button-primary auth-submit" type="submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}<ArrowRight size={16} /></button>
        </form>
        <p className="auth-secure"><ShieldCheck size={14} /> Protected staff access</p>
      </section>
    </main>
  )
}

function AdminDashboard({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [view, setView] = useState<AdminView>('Overview')
  const [applications, setApplications] = useState<LoanRecord[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [selected, setSelected] = useState<LoanRecord | null>(null)
  const [documentLinks, setDocumentLinks] = useState<DocumentLinks | null>(null)
  const [documentError, setDocumentError] = useState('')
  const [updating, setUpdating] = useState(false)
  const [actionError, setActionError] = useState('')
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)

  useEffect(() => {
    let active = true
    async function checkRole() {
      if (!supabase) return
      const { data, error } = await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
      if (!active) return
      if (error) {
        setLoadError(error.message)
        setIsAdmin(false)
        return
      }
      setIsAdmin(data?.role === 'admin')
    }
    void checkRole()
    return () => { active = false }
  }, [session.user.id])

  const loadApplications = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    setLoadError('')
    const { data, error } = await supabase
      .from('loans')
      .select('id, client_id, principal_amount, interest_rate, term_months, purpose, status, created_at, clients!inner(id, first_name, last_name, full_name, contact_number, email, address, valid_id_url, selfie_with_id_url, status, created_at)')
      .order('created_at', { ascending: false })
      .limit(500)
    if (error) {
      setLoadError(error.message)
      setApplications([])
    } else {
      setApplications((data ?? []) as unknown as LoanRecord[])
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (isAdmin !== true || !supabase) return
    void loadApplications()
    const channel = supabase
      .channel('admin-applications')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loans' }, () => { void loadApplications() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, () => { void loadApplications() })
      .subscribe()
    return () => { void supabase?.removeChannel(channel) }
  }, [isAdmin, loadApplications])

  const visibleApplications = useMemo(() => {
    const query = search.trim().toLowerCase()
    return applications.filter(({ clients: client, id }) =>
      `${client.first_name} ${client.last_name} ${client.email} ${client.contact_number} ${id}`.toLowerCase().includes(query),
    )
  }, [applications, search])

  async function openDetails(application: LoanRecord) {
    setSelected(application)
    setDocumentLinks(null)
    setDocumentError('')
    setActionError('')
    if (!supabase) return
    const [idResult, selfieResult] = await Promise.all([
      application.clients.valid_id_url
        ? supabase.storage.from('loan-documents').createSignedUrl(application.clients.valid_id_url, 60)
        : Promise.resolve(null),
      application.clients.selfie_with_id_url
        ? supabase.storage.from('loan-documents').createSignedUrl(application.clients.selfie_with_id_url, 60)
        : Promise.resolve(null),
    ])
    const failedResult = idResult?.error ?? selfieResult?.error
    if (failedResult) {
      setDocumentError(failedResult.message)
      return
    }
    setDocumentLinks({
      validId: idResult?.data.signedUrl,
      selfie: selfieResult?.data.signedUrl,
    })
  }

  async function updateStatus(status: Exclude<ClientStatus, 'pending'>) {
    if (!supabase || !selected) return
    setUpdating(true)
    setActionError('')
    const { error } = await supabase.from('clients').update({ status }).eq('id', selected.client_id)
    if (error) {
      setActionError(error.message)
    } else {
      setApplications((current) => current.map((item) => item.client_id === selected.client_id
        ? { ...item, clients: { ...item.clients, status } }
        : item))
      setSelected((current) => current ? { ...current, clients: { ...current.clients, status } } : current)
    }
    setUpdating(false)
  }

  async function signOut() {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) setLoadError(error.message)
    else onSignOut()
  }

  const pendingCount = applications.filter(({ clients }) => clients.status === 'pending').length
  const totalRequested = applications.reduce((sum, application) => sum + Number(application.principal_amount), 0)

  if (isAdmin === null) {
    return <main className="admin-loading"><span className="loading-mark"><CircleDollarSign size={21} /></span><p>Checking staff access…</p></main>
  }
  if (!isAdmin) {
    return <main className="admin-auth-shell"><section className="auth-card access-denied"><span className="auth-icon"><LockKeyhole size={20} /></span><p className="eyebrow">Staff access only</p><h1>{loadError ? 'Unable to verify access.' : 'Access not enabled.'}</h1><p className="auth-description">{loadError || 'This account is not authorized to view lending applications. Contact your administrator if you need access.'}</p><button className="button-secondary" onClick={onSignOut}><LogOut size={15} /> Sign out</button></section></main>
  }

  return (
    <main className="admin-shell">
      <aside className="admin-sidebar">
        <Brand />
        <div className="workspace-label">WORKSPACE</div>
        <nav className="admin-nav" aria-label="Admin navigation">
          {(['Overview', 'Applications', 'Clients'] as const).map((item) => {
            const Icon = item === 'Overview' ? LayoutDashboard : item === 'Applications' ? FileCheck2 : Users
            return <button key={item} className={view === item ? 'admin-nav-item active' : 'admin-nav-item'} onClick={() => setView(item)}><Icon size={17} /><span>{item}</span>{item === 'Applications' && pendingCount > 0 && <i>{pendingCount}</i>}</button>
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="staff-card"><span className="staff-avatar">{initials(session.user.email?.split('@')[0] ?? 'H', 'L')}</span><span><b>Haven staff</b><small>{session.user.email}</small></span></div>
          <button className="sign-out-button" onClick={() => { void signOut() }}><LogOut size={16} />Sign out</button>
        </div>
      </aside>

      <section className="admin-main">
        <header className="admin-topbar">
          <div><p className="eyebrow">Lending workspace</p><h1>{view === 'Overview' ? 'Good to see you.' : view}</h1></div>
          <div className="today-label"><span className="online-dot" /> Private staff portal</div>
        </header>

        {loadError && <p className="admin-error" role="alert">{loadError}<button onClick={() => setLoadError('')} aria-label="Dismiss error"><X size={15} /></button></p>}

        {view === 'Overview' && (
          <>
            <section className="welcome-strip">
              <div><span className="welcome-icon"><Banknote size={19} /></span><div><b>Application overview</b><p>Review new requests and keep client information in one place.</p></div></div>
              <button className="button-primary button-compact" onClick={() => setView('Applications')}>View applications <ArrowRight size={15} /></button>
            </section>
            <section className="metric-grid">
              <article className="metric-card"><span className="metric-icon green"><Users size={17} /></span><span className="metric-label">Total applicants</span><strong>{applications.length}</strong><small>All submitted applications</small></article>
              <article className="metric-card"><span className="metric-icon gold"><Clock3 size={17} /></span><span className="metric-label">Awaiting review</span><strong>{pendingCount}</strong><small>Applications need attention</small></article>
              <article className="metric-card"><span className="metric-icon blue"><CircleDollarSign size={17} /></span><span className="metric-label">Amount requested</span><strong>{pesos(totalRequested)}</strong><small>Across all applications</small></article>
            </section>
            <ApplicationTable
              applications={visibleApplications.slice(0, 5)}
              loading={loading}
              onOpen={openDetails}
              title="Recent applications"
              onViewAll={() => setView('Applications')}
            />
          </>
        )}

        {(view === 'Applications' || view === 'Clients') && (
          <ApplicationTable
            applications={visibleApplications}
            loading={loading}
            onOpen={openDetails}
            title={view === 'Applications' ? 'All applications' : 'Client directory'}
            query={search}
            onQueryChange={setSearch}
            onRefresh={() => { void loadApplications() }}
          />
        )}
      </section>

      {selected && <ApplicationDialog
        application={selected}
        documents={documentLinks}
        documentError={documentError}
        actionError={actionError}
        updating={updating}
        onClose={() => setSelected(null)}
        onStatusChange={(status) => { void updateStatus(status) }}
      />}
    </main>
  )
}

function ApplicationTable({
  applications,
  loading,
  onOpen,
  title,
  onViewAll,
  query,
  onQueryChange,
  onRefresh,
}: {
  applications: LoanRecord[]
  loading: boolean
  onOpen: (application: LoanRecord) => void
  title: string
  onViewAll?: () => void
  query?: string
  onQueryChange?: (value: string) => void
  onRefresh?: () => void
}) {
  const [selectedApplicationId, setSelectedApplicationId] = useState<string | null>(null)

  function openApplication(application: LoanRecord) {
    setSelectedApplicationId(application.id)
    onOpen(application)
  }

  return (
    <section className="applications-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Client records</p><h2>{title}</h2></div>
        <div className="panel-tools">
          {onQueryChange && <label className="search-control"><Search size={16} /><input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Search applicants" /></label>}
          {onRefresh && <button className="refresh-button" onClick={onRefresh}>Refresh</button>}
          {onViewAll && <button className="text-button" onClick={onViewAll}>View all <ArrowRight size={14} /></button>}
        </div>
      </div>
      <div className="table-scroll">
        <table className="application-table">
          <thead><tr><th>Applicant</th><th>Loan request</th><th>Submitted</th><th>Review status</th></tr></thead>
          <tbody>
            {loading ? <tr><td className="table-message" colSpan={4}>Loading secure records…</td></tr> : applications.map((application) => {
              const { clients: client } = application
              return (
                <tr
                  key={application.id}
                  className={selectedApplicationId === application.id ? 'application-row is-open' : 'application-row'}
                  tabIndex={0}
                  aria-label={`Review application for ${client.first_name} ${client.last_name}`}
                  aria-haspopup="dialog"
                  aria-selected={selectedApplicationId === application.id}
                  onClick={() => openApplication(application)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openApplication(application)
                    }
                  }}
                >
                  <td><span className="applicant-cell"><i>{initials(client.first_name, client.last_name)}</i><span><b>{client.first_name} {client.last_name}</b><small>{client.email}</small></span></span></td>
                  <td><span className="loan-cell"><b>{pesos(application.principal_amount)}</b><small>{application.term_months} {application.term_months === 1 ? 'month' : 'months'}</small></span></td>
                  <td>{new Date(client.created_at).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  <td><span className={`status-pill ${client.status}`}>{client.status}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!loading && applications.length === 0 && <div className="empty-table"><span className="empty-icon"><Search size={18} /></span><b>No applications found</b><span>New client applications will appear here.</span></div>}
      </div>
    </section>
  )
}

function ApplicationDialog({
  application,
  documents,
  documentError,
  actionError,
  updating,
  onClose,
  onStatusChange,
}: {
  application: LoanRecord
  documents: DocumentLinks | null
  documentError: string
  actionError: string
  updating: boolean
  onClose: () => void
  onStatusChange: (status: Exclude<ClientStatus, 'pending'>) => void
}) {
  const { clients: client } = application
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="application-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <header className="dialog-header"><div><p className="eyebrow">Application review</p><h2 id="dialog-title">{client.first_name} {client.last_name}</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close details"><X size={19} /></button></header>
        <div className="dialog-content">
          <div className="detail-status-row"><span className={`status-pill ${client.status}`}>{client.status}</span><span>Submitted {new Date(client.created_at).toLocaleDateString('en-PH', { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>
          <section className="detail-section"><h3>Contact information</h3><div className="detail-grid"><div className="detail-item"><Mail size={15} /><span><small>Email address</small><b>{client.email}</b></span></div><div className="detail-item"><Phone size={15} /><span><small>Contact number</small><b>{client.contact_number}</b></span></div><div className="detail-item detail-wide"><MapPin size={15} /><span><small>Home address</small><b>{client.address}</b></span></div></div></section>
          <section className="detail-section"><h3>Loan request</h3><div className="loan-summary"><div><small>Amount requested</small><strong>{pesos(application.principal_amount)}</strong></div><div><small>Repayment period</small><strong>{application.term_months} {application.term_months === 1 ? 'month' : 'months'}</strong></div><div className="loan-purpose"><small>Purpose</small><p>{application.purpose || 'Not provided'}</p></div></div></section>
          <section className="detail-section"><h3>Identity documents</h3><div className="document-list">
            {documents && <>
              {documents.validId ? <a href={documents.validId} target="_blank" rel="noreferrer"><FileCheck2 size={17} /><span><b>Government ID</b><small>Private, time-limited access</small></span><ArrowDownToLine size={16} /></a> : <p className="documents-loading">No ID document saved for this application.</p>}
              {documents.selfie ? <a href={documents.selfie} target="_blank" rel="noreferrer"><FileImage size={17} /><span><b>Selfie with ID</b><small>Private, time-limited access</small></span><ArrowDownToLine size={16} /></a> : <p className="documents-loading">No selfie saved for this application.</p>}
            </>}
            {!documents && (documentError ? <p className="document-error" role="alert">{documentError}</p> : <p className="documents-loading">Loading private documents…</p>)}
          </div></section>
          {actionError && <p className="form-error" role="alert">{actionError}</p>}
        </div>
        <footer className="dialog-footer">
          <button className="button-secondary" onClick={onClose}>Close</button>
          {client.status === 'pending' && <div><button className="decline-button" disabled={updating} onClick={() => onStatusChange('rejected')}>Decline</button><button className="button-primary" disabled={updating} onClick={() => onStatusChange('approved')}>{updating ? 'Saving…' : 'Approve application'}<Check size={15} /></button></div>}
        </footer>
      </section>
    </div>
  )
}

function AdminPage() {
  const [session, setSession] = useState<Session | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [sessionError, setSessionError] = useState('')

  useEffect(() => {
    if (!supabase) {
      setCheckingSession(false)
      return
    }
    let active = true
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setSessionError(error.message)
      setSession(data.session)
      setCheckingSession(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setCheckingSession(false)
    })
    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  if (!supabase) {
    return <main className="admin-auth-shell"><section className="auth-card"><span className="auth-icon"><LockKeyhole size={20} /></span><p className="eyebrow">Setup required</p><h1>Connect your workspace.</h1><p className="auth-description">Add your Supabase project URL and public anon key to the deployment environment, then run the database setup script.</p><Link className="button-primary auth-submit" to="/">Return to application <ArrowRight size={16} /></Link></section></main>
  }
  if (checkingSession) return <main className="admin-loading"><span className="loading-mark"><CircleDollarSign size={21} /></span><p>Opening secure workspace…</p></main>
  if (!session) return <AdminSignIn onSignedIn={setSession} initialError={sessionError ? `Unable to restore your previous session: ${sessionError}` : ''} />
  return <AdminDashboard session={session} onSignOut={() => setSession(null)} />
}

export default function LendingApp() {
  return <Routes><Route path="/" element={<ClientGateway />} /><Route path="/admin" element={<AdminPage />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes>
}
