// ==================== UTILITÁRIOS ====================

let accessToken = sessionStorage.getItem('accessToken') || '';
let refreshToken = sessionStorage.getItem('refreshToken') || '';

function setSession(tokens) {
  accessToken = tokens.accessToken;
  refreshToken = tokens.refreshToken;
  sessionStorage.setItem('accessToken', accessToken);
  sessionStorage.setItem('refreshToken', refreshToken);
}
function clearSession() {
  accessToken = ''; refreshToken = '';
  sessionStorage.removeItem('accessToken'); sessionStorage.removeItem('refreshToken');
  document.getElementById('btn-logout').hidden = true;
  document.getElementById('auth-overlay').hidden = false;
}
function showAuthError(message = '') { document.getElementById('auth-error').textContent = message; }
function showLogin() {
  document.getElementById('auth-title').textContent = 'Iniciar sessao';
  document.getElementById('auth-description').textContent = 'Use a sua conta de administrador para aceder a plataforma.';
  document.getElementById('form-login').hidden = false; document.getElementById('form-register').hidden = true;
  document.getElementById('btn-show-register').hidden = false; document.getElementById('btn-show-login').hidden = true; showAuthError();
}
function showRegister() {
  document.getElementById('auth-title').textContent = 'Configurar a primeira conta';
  document.getElementById('auth-description').textContent = 'Esta opcao funciona apenas enquanto nao existir um administrador.';
  document.getElementById('form-login').hidden = true; document.getElementById('form-register').hidden = false;
  document.getElementById('btn-show-register').hidden = true; document.getElementById('btn-show-login').hidden = false; showAuthError();
}
async function refreshSession() {
  if (!refreshToken) return false;
  const response = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }) });
  const data = await response.json(); if (!response.ok) return false; setSession(data.tokens); return true;
}
async function startAuthenticatedApp() {
  document.getElementById('auth-overlay').hidden = true; document.getElementById('btn-logout').hidden = false; await inicializar();
}
document.getElementById('btn-show-register').addEventListener('click', showRegister);
document.getElementById('btn-show-login').addEventListener('click', showLogin);
document.getElementById('form-login').addEventListener('submit', async event => {
  event.preventDefault(); showAuthError();
  const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: document.getElementById('login-email').value, password: document.getElementById('login-password').value }) });
  const data = await response.json(); if (!response.ok) return showAuthError(data.erro || 'Nao foi possivel iniciar sessao.');
  setSession(data.tokens); event.target.reset(); await startAuthenticatedApp();
});
document.getElementById('form-register').addEventListener('submit', async event => {
  event.preventDefault(); showAuthError();
  const response = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: document.getElementById('register-name').value, email: document.getElementById('register-email').value, password: document.getElementById('register-password').value, confirmPassword: document.getElementById('register-password-confirm').value }) });
  const data = await response.json(); if (!response.ok) return showAuthError(data.erro || 'Nao foi possivel criar a conta.');
  setSession(data.tokens); event.target.reset(); await startAuthenticatedApp();
});
document.getElementById('btn-logout').addEventListener('click', async () => {
  try { await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ refreshToken }) }); } finally { clearSession(); showLogin(); }
});

function mostrarToast(mensagem, tipo = '') {
  const toast = document.getElementById('toast');
  toast.textContent = mensagem;
  toast.className = 'toast show ' + tipo;
  setTimeout(() => {
    toast.className = 'toast';
  }, 3000);
}

function mostrarResultado(elementoId, mensagem, tipo) {
  const el = document.getElementById(elementoId);
  el.textContent = mensagem;
  el.className = 'resultado ' + tipo;
}

let alertasDashboard = JSON.parse(localStorage.getItem('alertasDashboard') || '[]');

function registarAlertaDashboard(mensagem, url = '') {
  const alerta = {
    id: Date.now() + Math.random(),
    mensagem,
    url,
    data: new Date().toLocaleString('pt-PT')
  };
  alertasDashboard = [alerta, ...alertasDashboard].slice(0, 50);
  localStorage.setItem('alertasDashboard', JSON.stringify(alertasDashboard));
  renderizarAlertasDashboard();
}

function renderizarAlertasDashboard() {
  const lista = document.getElementById('lista-alertas-dashboard');
  if (!lista) return;
  if (alertasDashboard.length === 0) {
    lista.innerHTML = '<p class="dashboard-alerts-vazio">Não existem erros ou conflitos registados.</p>';
    return;
  }
  lista.innerHTML = alertasDashboard.map(alerta => `
    <div class="dashboard-alerta">
      <span class="dashboard-alerta-icone">⚠️</span>
      <div><strong>${escaparHtml(alerta.mensagem)}</strong><small>${escaparHtml(alerta.data)}${alerta.url ? ` · ${escaparHtml(alerta.url)}` : ''}</small></div>
    </div>
  `).join('');
}

function escaparHtml(valor) {
  return String(valor).replace(/[&<>'"]/g, caracter => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[caracter]);
}

document.getElementById('btn-limpar-alertas').addEventListener('click', () => {
  alertasDashboard = [];
  localStorage.removeItem('alertasDashboard');
  renderizarAlertasDashboard();
});

renderizarAlertasDashboard();

function formatarData(data) {
  if (!data) return '';
  const partes = data.split('-');
  if (partes.length !== 3) return data;
  return partes[2] + '/' + partes[1] + '/' + partes[0];
}

async function api(url, opcoes = {}) {
  try {
    const headers = new Headers(opcoes.headers || {});
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    let resposta = await fetch(url, { ...opcoes, headers });
    if (resposta.status === 401 && url !== '/api/auth/refresh' && await refreshSession()) {
      headers.set('Authorization', `Bearer ${accessToken}`);
      resposta = await fetch(url, { ...opcoes, headers });
    }
    const dados = await resposta.json();
    if (!resposta.ok) {
      if (resposta.status === 401 || resposta.status === 403) clearSession();
      const mensagem = dados.erro || 'Erro desconhecido';
      registarAlertaDashboard(mensagem, url);
      throw new Error(mensagem);
    }
    return dados;
  } catch (erro) {
    if (erro instanceof TypeError) {
      registarAlertaDashboard('Não foi possível comunicar com o servidor.', url);
    }
    throw erro;
  }
}

// ==================== NAVEGAÇÃO ====================

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

// ==================== DASHBOARD ====================

async function carregarEstatisticas() {
  try {
    const stats = await api('/api/estatisticas');
    document.getElementById('stat-professores').textContent = stats.professores;
    document.getElementById('stat-exames').textContent = stats.exames;
    document.getElementById('stat-salas').textContent = stats.salas;
    document.getElementById('stat-vigilancias').textContent = stats.vigilancias;
  } catch (erro) {
    console.error('Erro ao carregar estatísticas:', erro);
  }
}

// ==================== PROFESSORES ====================

// Adicionar professor manualmente
document.getElementById('form-professor').addEventListener('submit', async (e) => {
  e.preventDefault();

  const cargoSelecionado = document.getElementById('professor-cargo').value;
  const professor = {
    nome: document.getElementById('professor-nome').value.trim(),
    numero_grupo: parseInt(document.getElementById('professor-grupo').value),
    disciplina: document.getElementById('professor-disciplina').value.trim(),
    cargoId: cargoSelecionado ? parseInt(cargoSelecionado) : null,
    email: document.getElementById('professor-email').value.trim()
  };

  try {
    await api('/api/professores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(professor)
    });
    mostrarResultado('resultado-professor', '✅ Professor adicionado com sucesso!', 'sucesso');
    mostrarToast('Professor adicionado com sucesso!', 'sucesso');
    e.target.reset();
    popularCargosSelect(document.getElementById('professor-cargo'));
    carregarProfessores();
    carregarEstatisticas();
  } catch (erro) {
    mostrarResultado('resultado-professor', '❌ ' + erro.message, 'erro');
    mostrarToast(erro.message, 'erro');
  }
});

document.getElementById('form-importar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ficheiro = document.getElementById('ficheiro-excel').files[0];
  if (!ficheiro) {
    mostrarResultado('resultado-importacao', 'Selecione um ficheiro Excel.', 'erro');
    return;
  }

  const formData = new FormData();
  formData.append('ficheiro', ficheiro);

  try {
    const resposta = await fetch('/api/professores/importar', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: formData
    });
    const dados = await resposta.json();
    if (!resposta.ok) {
      const mensagem = dados.erro || 'Erro ao importar';
      registarAlertaDashboard(mensagem, '/api/professores/importar');
      throw new Error(mensagem);
    }
    mostrarResultado(
      'resultado-importacao',
      `✅ Importados ${dados.importados} professores. ${dados.ignorados > 0 ? `(${dados.ignorados} linhas ignoradas)` : ''}${dados.cargosNaoEncontrados > 0 ? ` ${dados.cargosNaoEncontrados} cargos não associados.` : ''}${dados.disponibilidade ? ` Disponibilidade: ${dados.disponibilidade.disponiveis} Sim, ${dados.disponibilidade.indisponiveis} Não${dados.disponibilidade.colunaEncontrada ? '.' : ' (coluna não encontrada; foi usado Sim por defeito).'}` : ''}`,
      'sucesso'
    );
    mostrarToast('Professores importados com sucesso!', 'sucesso');
    document.getElementById('ficheiro-excel').value = '';
    carregarProfessores();
    carregarEstatisticas();
  } catch (erro) {
    mostrarResultado('resultado-importacao', '❌ ' + erro.message, 'erro');
    mostrarToast(erro.message, 'erro');
  }
});

let professoresData = [];
let cargosData = [];
let examesData = [];
let sortProf = { campo: 'nome', ordem: 'asc' };
let pesquisaProfessores = '';

function normalizarPesquisa(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function popularCargosSelect(selectEl, valorSelecionado = '') {
  if (!selectEl) return;

  selectEl.innerHTML = '<option value="">Sem cargo</option>' + cargosData
    .slice()
    .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome))
    .map(cargo => `<option value="${cargo.id}">${cargo.nome} (ordem ${cargo.ordem})</option>`)
    .join('');

  if (valorSelecionado !== '' && valorSelecionado !== null && valorSelecionado !== undefined) {
    selectEl.value = String(valorSelecionado);
  }
}

function ordenarProfessores() {
  const pesquisa = normalizarPesquisa(pesquisaProfessores);
  const data = professoresData.filter(professor => {
    if (!pesquisa) return true;
    return [
      professor.nome,
      professor.numero_grupo,
      professor.disciplina,
      professor.cargo_nome,
      professor.email
    ].some(valor => normalizarPesquisa(valor).includes(pesquisa));
  });
  const { campo, ordem } = sortProf;
  data.sort((a, b) => {
    let va = a[campo];
    let vb = b[campo];
    if (typeof va === 'string') va = va.toLowerCase();
    if (typeof vb === 'string') vb = vb.toLowerCase();
    if (va < vb) return ordem === 'asc' ? -1 : 1;
    if (va > vb) return ordem === 'asc' ? 1 : -1;
    return 0;
  });
  return data;
}

function renderizarProfessores() {
  const tbody = document.getElementById('tabela-professores');
  tbody.innerHTML = '';

  const professores = ordenarProfessores();

  if (professores.length === 0) {
    const mensagem = professoresData.length > 0
      ? 'Nenhum professor encontrado para esta pesquisa.'
      : 'Nenhum professor importado.';
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#999;">${mensagem}</td></tr>`;
    return;
  }

  professores.forEach(p => {
    const tr = document.createElement('tr');
    tr.dataset.id = p.id;
    tr.innerHTML = `
      <td>${p.nome}</td>
      <td>${p.numero_grupo}</td>
      <td>${p.disciplina}</td>
      <td>${p.cargo_nome || '—'}</td>
      <td>${p.email || '—'}</td>
      <td>
        <select class="professor-disponivel" data-id="${p.id}" aria-label="Disponibilidade de ${p.nome}">
          <option value="1"${Number(p.disponivel) !== 0 ? ' selected' : ''}>Sim</option>
          <option value="0"${Number(p.disponivel) === 0 ? ' selected' : ''}>Não</option>
        </select>
      </td>
      <td>
        <span class="indisponibilidades-resumo">${contarIndisponibilidades(p.indisponibilidades) || 'Nenhuma'}</span>
        <button class="btn-secondary btn-small btn-editar-indisponibilidades" data-id="${p.id}" title="Gerir indisponibilidades">📅</button>
      </td>
      <td>
        <button class="btn-secondary btn-small btn-editar-professor" data-id="${p.id}">✏️</button>
        <button class="btn-danger btn-small btn-apagar-professor" data-id="${p.id}">🗑️</button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  // Atualizar indicadores de ordenação
  document.querySelectorAll('#tab-professores th.sortable').forEach(th => {
    th.classList.remove('sort-asc', 'sort-desc');
    if (th.dataset.sort === sortProf.campo) {
      th.classList.add(sortProf.ordem === 'asc' ? 'sort-asc' : 'sort-desc');
    }
  });
}

// Event delegation para botões de editar/apagar professor
document.getElementById('tabela-professores').addEventListener('click', (e) => {
  const btnEditar = e.target.closest('.btn-editar-professor');
  const btnEditarIndisponibilidades = e.target.closest('.btn-editar-indisponibilidades');
  const btnApagar = e.target.closest('.btn-apagar-professor');

  if (btnEditarIndisponibilidades) {
    const professor = professoresData.find(p => p.id === Number(btnEditarIndisponibilidades.dataset.id));
    if (professor) abrirModalIndisponibilidades(professor);
  } else if (btnEditar) {
    const id = parseInt(btnEditar.dataset.id);
    const prof = professoresData.find(p => p.id === id);
    if (prof) {
      abrirModalEditarProfessor(prof.id, prof.nome, prof.numero_grupo, prof.disciplina, prof.cargo_id, prof.email, prof.disponivel, prof.indisponibilidades);
    }
  } else if (btnApagar) {
    const id = parseInt(btnApagar.dataset.id);
    apagarProfessor(id);
  }
});

document.getElementById('tabela-professores').addEventListener('change', async (e) => {
  const campo = e.target.closest('.professor-disponivel');
  if (!campo) return;

  const professor = professoresData.find(p => p.id === Number(campo.dataset.id));
  if (!professor) return;

  const dados = { disponivel: campo.value === '1' };
  try {
    await api('/api/professores/' + professor.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados)
    });
    Object.assign(professor, dados);
    mostrarToast('Dados do professor atualizados.', 'sucesso');
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
    carregarProfessores();
  }
});

function contarIndisponibilidades(valor) {
  return String(valor || '').split(';').filter(item => item.trim()).length;
}

async function carregarProfessores() {
  try {
    professoresData = await api('/api/professores');
    renderizarProfessores();
  } catch (erro) {
    console.error('Erro ao carregar professores:', erro);
  }
}

async function carregarCargos() {
  try {
    cargosData = await api('/api/cargos');
    popularCargosSelect(document.getElementById('professor-cargo'));
    popularCargosSelect(document.getElementById('editar-professor-cargo'));
    renderizarCargos();
  } catch (erro) {
    console.error('Erro ao carregar cargos:', erro);
  }
}

// Ordenação por clique nos cabeçalhos
document.querySelectorAll('#tab-professores th.sortable').forEach(th => {
  th.addEventListener('click', () => {
    const campo = th.dataset.sort;
    if (sortProf.campo === campo) {
      sortProf.ordem = sortProf.ordem === 'asc' ? 'desc' : 'asc';
    } else {
      sortProf.campo = campo;
      sortProf.ordem = 'asc';
    }
    renderizarProfessores();
  });
});

document.getElementById('pesquisa-professores').addEventListener('input', (e) => {
  pesquisaProfessores = e.target.value;
  renderizarProfessores();
});

async function apagarProfessor(id) {
  if (!confirm('Tem a certeza que deseja apagar este professor?')) return;
  try {
    await api('/api/professores/' + id, { method: 'DELETE' });
    mostrarToast('Professor apagado.', 'sucesso');
    carregarProfessores();
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

document.getElementById('btn-apagar-professores').addEventListener('click', async () => {
  if (!confirm('Tem a certeza que deseja apagar TODOS os professores?')) return;
  try {
    await api('/api/professores', { method: 'DELETE' });
    mostrarToast('Todos os professores foram apagados.', 'sucesso');
    carregarProfessores();
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

// ==================== EDITAR PROFESSOR (MODAL) ====================

let professorEmEdicao = null;

function abrirModalEditarProfessor(id, nome, numeroGrupo, disciplina, cargoId, email = '', disponivel = 1, indisponibilidades = '') {
  professorEmEdicao = id;
  document.getElementById('editar-professor-nome').value = nome;
  document.getElementById('editar-professor-grupo').value = numeroGrupo;
  document.getElementById('editar-professor-disciplina').value = disciplina;
  document.getElementById('editar-professor-email').value = email || '';
  document.getElementById('editar-professor-disponivel').value = Number(disponivel) === 0 ? '0' : '1';
  popularCargosSelect(document.getElementById('editar-professor-cargo'), cargoId || '');
  document.getElementById('modal-editar-professor').classList.add('show');
}

function fecharModalEditarProfessor() {
  document.getElementById('modal-editar-professor').classList.remove('show');
  professorEmEdicao = null;
}

function opcoesExamesIndisponibilidade(exameSelecionado = '') {
  return '<option value="">Selecionar exame</option>' + examesData
    .map(exame => `<option value="${exame.id}"${String(exame.id) === String(exameSelecionado) ? ' selected' : ''}>${exame.codigo} — ${exame.disciplina} (${formatarData(exame.data)} ${exame.hora_inicio})</option>`)
    .join('');
}

function criarLinhaIndisponibilidade(indisponibilidade = {}) {
  const linha = document.createElement('div');
  linha.className = 'indisponibilidade-linha';
  linha.innerHTML = `
    <select class="indisponibilidade-tipo" aria-label="Tipo de indisponibilidade">
      <option value="data"${indisponibilidade.tipo === 'data' ? ' selected' : ''}>Dia ou período</option>
      <option value="exame"${indisponibilidade.tipo === 'exame' ? ' selected' : ''}>Exame do sistema</option>
    </select>
    <input type="date" class="indisponibilidade-data" value="${indisponibilidade.data || ''}" aria-label="Data da indisponibilidade">
    <select class="indisponibilidade-periodo" aria-label="Período da indisponibilidade">
      <option value="dia"${indisponibilidade.periodo === 'dia' ? ' selected' : ''}>Todo o dia</option>
      <option value="manha"${indisponibilidade.periodo === 'manha' ? ' selected' : ''}>Manhã</option>
      <option value="tarde"${indisponibilidade.periodo === 'tarde' ? ' selected' : ''}>Tarde</option>
    </select>
    <select class="indisponibilidade-exame" aria-label="Exame da indisponibilidade">${opcoesExamesIndisponibilidade(indisponibilidade.exameId)}</select>
    <button type="button" class="btn-danger btn-small btn-remover-indisponibilidade" title="Remover indisponibilidade">🗑️</button>
  `;
  const atualizarCampos = () => {
    const tipoData = linha.querySelector('.indisponibilidade-tipo').value === 'data';
    linha.querySelector('.indisponibilidade-data').hidden = !tipoData;
    linha.querySelector('.indisponibilidade-periodo').hidden = !tipoData;
    linha.querySelector('.indisponibilidade-exame').hidden = tipoData;
  };
  linha.querySelector('.indisponibilidade-tipo').addEventListener('change', atualizarCampos);
  linha.querySelector('.btn-remover-indisponibilidade').addEventListener('click', () => linha.remove());
  atualizarCampos();
  return linha;
}

function interpretarIndisponibilidades(valor) {
  return String(valor || '').split(';').filter(item => item.trim()).map(item => {
    const entrada = item.trim();
    const exameId = entrada.match(/^exame:(\d+)$/i);
    if (exameId) return { tipo: 'exame', exameId: exameId[1] };
    const periodo = entrada.match(/^(\d{4}-\d{2}-\d{2})\s+(manha|tarde)$/i);
    if (periodo) return { tipo: 'data', data: periodo[1], periodo: periodo[2].toLowerCase() };
    const exame = examesData.find(itemExame => itemExame.codigo.toLowerCase() === entrada.toLowerCase());
    if (exame) return { tipo: 'exame', exameId: exame.id };
    return { tipo: 'data', data: entrada, periodo: 'dia' };
  });
}

let professorIndisponibilidadesEmEdicao = null;

function abrirModalIndisponibilidades(professor) {
  professorIndisponibilidadesEmEdicao = professor;
  const lista = document.getElementById('lista-indisponibilidades');
  lista.innerHTML = '';
  interpretarIndisponibilidades(professor.indisponibilidades).forEach(item => lista.appendChild(criarLinhaIndisponibilidade(item)));
  document.getElementById('modal-indisponibilidades').classList.add('show');
}

function fecharModalIndisponibilidades() {
  document.getElementById('modal-indisponibilidades').classList.remove('show');
  professorIndisponibilidadesEmEdicao = null;
}

document.getElementById('btn-editar-indisponibilidades').addEventListener('click', () => {
  const professor = professoresData.find(p => p.id === professorEmEdicao);
  if (professor) abrirModalIndisponibilidades(professor);
});

document.getElementById('btn-adicionar-indisponibilidade').addEventListener('click', () => {
  document.getElementById('lista-indisponibilidades').appendChild(criarLinhaIndisponibilidade({ tipo: 'data', periodo: 'dia' }));
});

document.getElementById('btn-guardar-indisponibilidades').addEventListener('click', async () => {
  if (!professorIndisponibilidadesEmEdicao) return;
  const entradas = [...document.querySelectorAll('#lista-indisponibilidades .indisponibilidade-linha')].map(linha => {
    if (linha.querySelector('.indisponibilidade-tipo').value === 'exame') {
      const exameId = linha.querySelector('.indisponibilidade-exame').value;
      return exameId ? `EXAME:${exameId}` : '';
    }
    const data = linha.querySelector('.indisponibilidade-data').value;
    const periodo = linha.querySelector('.indisponibilidade-periodo').value;
    return data ? `${data}${periodo === 'dia' ? '' : ` ${periodo}`}` : '';
  }).filter(Boolean);
  try {
    await api('/api/professores/' + professorIndisponibilidadesEmEdicao.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ indisponibilidades: entradas.join('; ') })
    });
    professorIndisponibilidadesEmEdicao.indisponibilidades = entradas.join('; ');
    fecharModalIndisponibilidades();
    renderizarProfessores();
    mostrarToast('Indisponibilidades atualizadas.', 'sucesso');
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

document.getElementById('form-editar-professor').addEventListener('submit', async (e) => {
  e.preventDefault();

  if (!professorEmEdicao) return;

  const cargoSelecionado = document.getElementById('editar-professor-cargo').value;
  const professorAtual = professoresData.find(professor => professor.id === professorEmEdicao);
  const professor = {
    nome: document.getElementById('editar-professor-nome').value.trim(),
    numero_grupo: parseInt(document.getElementById('editar-professor-grupo').value),
    disciplina: document.getElementById('editar-professor-disciplina').value.trim(),
    cargoId: cargoSelecionado ? parseInt(cargoSelecionado) : null,
    email: document.getElementById('editar-professor-email').value.trim(),
    disponivel: document.getElementById('editar-professor-disponivel').value === '1',
    indisponibilidades: professorAtual?.indisponibilidades || ''
  };

  try {
    await api('/api/professores/' + professorEmEdicao, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(professor)
    });
    mostrarToast('Professor atualizado com sucesso!', 'sucesso');
    fecharModalEditarProfessor();
    carregarProfessores();
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

// Fechar modal ao clicar fora
document.getElementById('modal-editar-professor').addEventListener('click', (e) => {
  if (e.target === document.getElementById('modal-editar-professor')) {
    fecharModalEditarProfessor();
  }
});

// ==================== CARGOS ====================

document.getElementById('form-cargo').addEventListener('submit', async (e) => {
  e.preventDefault();

  const cargo = {
    nome: document.getElementById('cargo-nome').value.trim(),
    ordem: Number(document.getElementById('cargo-ordem').value)
  };

  try {
    await api('/api/cargos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cargo)
    });
    mostrarResultado('resultado-cargo', '✅ Cargo adicionado com sucesso!', 'sucesso');
    mostrarToast('Cargo adicionado com sucesso!', 'sucesso');
    e.target.reset();
    carregarCargos();
    carregarProfessores();
  } catch (erro) {
    mostrarResultado('resultado-cargo', '❌ ' + erro.message, 'erro');
    mostrarToast(erro.message, 'erro');
  }
});

function ordenarCargos() {
  return [...cargosData].sort((a, b) => {
    const diferenca = (a.ordem || 0) - (b.ordem || 0);
    return diferenca !== 0 ? diferenca : a.nome.localeCompare(b.nome);
  });
}

function renderizarCargos() {
  const tbody = document.getElementById('tabela-cargos');
  if (!tbody) return;

  tbody.innerHTML = '';
  const cargos = ordenarCargos();

  if (cargos.length === 0) {
    tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:#999;">Nenhum cargo definido.</td></tr>';
    return;
  }

  cargos.forEach(cargo => {
    const tr = document.createElement('tr');
    tr.dataset.id = cargo.id;
    tr.draggable = true;
    tr.innerHTML = `
      <td><span class="drag-handle">⋮⋮</span>${cargo.nome}</td>
      <td>${cargo.ordem}</td>
      <td>
        <button class="btn-danger btn-small btn-apagar-cargo" data-id="${cargo.id}">🗑️ Remover</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

let cargoArrastadoId = null;

document.getElementById('tabela-cargos').addEventListener('click', async (e) => {
  const btnApagar = e.target.closest('.btn-apagar-cargo');
  if (!btnApagar) return;

  const id = parseInt(btnApagar.dataset.id);
  if (!confirm('Tem a certeza que deseja remover este cargo?')) return;

  try {
    await api('/api/cargos/' + id, { method: 'DELETE' });
    mostrarToast('Cargo removido e professores atualizados.', 'sucesso');
    carregarCargos();
    carregarProfessores();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

document.getElementById('tabela-cargos').addEventListener('dragstart', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;

  cargoArrastadoId = parseInt(tr.dataset.id);
  tr.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
});

document.getElementById('tabela-cargos').addEventListener('dragover', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  e.preventDefault();
  tr.classList.add('drag-over');
});

document.getElementById('tabela-cargos').addEventListener('dragleave', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (tr) tr.classList.remove('drag-over');
});

document.getElementById('tabela-cargos').addEventListener('drop', async (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr || cargoArrastadoId === null) return;

  e.preventDefault();
  const destinoId = parseInt(tr.dataset.id);
  if (destinoId === cargoArrastadoId) {
    tr.classList.remove('drag-over');
    return;
  }

  const ordenados = ordenarCargos();
  const origemIndex = ordenados.findIndex(cargo => cargo.id === cargoArrastadoId);
  const destinoIndex = ordenados.findIndex(cargo => cargo.id === destinoId);

  if (origemIndex === -1 || destinoIndex === -1) {
    cargoArrastadoId = null;
    return;
  }

  const [cargoMovido] = ordenados.splice(origemIndex, 1);
  ordenados.splice(destinoIndex, 0, cargoMovido);

  const ids = ordenados.map(cargo => cargo.id);

  try {
    await api('/api/cargos/reordenar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids })
    });
    mostrarToast('Ordem dos cargos atualizada.', 'sucesso');
    carregarCargos();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  } finally {
    cargoArrastadoId = null;
    tr.classList.remove('drag-over');
    document.querySelectorAll('#tabela-cargos tr').forEach(row => row.classList.remove('dragging'));
  }
});

document.getElementById('tabela-cargos').addEventListener('dragend', () => {
  cargoArrastadoId = null;
  document.querySelectorAll('#tabela-cargos tr').forEach(row => {
    row.classList.remove('dragging');
    row.classList.remove('drag-over');
  });
});

// ==================== EXAMES ====================

document.getElementById('form-exame').addEventListener('submit', async (e) => {
  e.preventDefault();

  const exame = {
    codigo: document.getElementById('exame-codigo').value.trim(),
    disciplina: document.getElementById('exame-disciplina').value.trim(),
    numero_grupo: parseInt(document.getElementById('exame-grupo').value),
    fase: parseInt(document.getElementById('exame-fase').value),
    ee: document.getElementById('exame-ee').checked,
    sp: document.getElementById('exame-sp').checked,
    ne: document.getElementById('exame-ne').checked,
    data: document.getElementById('exame-data').value,
    hora_inicio: document.getElementById('exame-hora-inicio').value,
    hora_fim: document.getElementById('exame-hora-fim').value
  };

  try {
    await api('/api/exames', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(exame)
    });
    mostrarToast('Exame adicionado com sucesso!', 'sucesso');
    e.target.reset();
    carregarExames();
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

async function carregarExames() {
  try {
    const exames = await api('/api/exames');
    examesData = exames;
    document.getElementById('btn-imprimir-exames-listagem').disabled = exames.length === 0;
    const tbody = document.getElementById('tabela-exames');
    tbody.innerHTML = '';

    if (exames.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;color:#999;">Nenhum exame registado.</td></tr>';
      return;
    }

    exames.forEach(ex => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${ex.codigo}</td>
        <td>${ex.disciplina}</td>
        <td>${ex.numero_grupo}</td>
        <td>${ex.fase}ª Fase</td>
        <td>${ex.ee ? '✕' : ''}</td>
        <td>${ex.sp ? '✕' : ''}</td>
        <td>${ex.ne ? '✕' : ''}</td>
        <td>${formatarData(ex.data)}</td>
        <td>${ex.hora_inicio}</td>
        <td>
          <button class="btn-secondary btn-small" onclick="abrirModalEditarExame(${ex.id})">✏️</button>
          <button class="btn-danger btn-small" onclick="apagarExame(${ex.id})">🗑️</button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Atualizar selects de exames
    atualizarSelectExames(exames);
  } catch (erro) {
    console.error('Erro ao carregar exames:', erro);
  }
}

function formatarHorarioListagem(vigilancia) {
  return vigilancia.hora_fim
    ? `${vigilancia.hora_inicio}–${vigilancia.hora_fim}`
    : vigilancia.hora_inicio;
}

function renderizarLinhaListagem(vigilancia, mostrarData = true) {
  return `
    <tr>
      <td>${mostrarData && vigilancia.data ? `<small>${formatarData(vigilancia.data)}</small>` : ''}<strong>${escaparHtml(vigilancia.exame_codigo)}</strong><small>${escaparHtml(vigilancia.exame_disciplina)}</small></td>
      <td>${formatarHorarioListagem(vigilancia)}</td>
      <td>${escaparHtml(vigilancia.sala_nome)}</td>
      <td>${escaparHtml(vigilancia.professor_nome)}<small>(${vigilancia.professor_grupo} · ${escaparHtml(vigilancia.professor_disciplina)})</small></td>
      <td class="assinatura-linha"></td>
    </tr>
  `;
}

function preencherTabelaListagem(elementoId, vigilancias, agruparPorData = false) {
  const tbody = document.getElementById(elementoId);
  if (vigilancias.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="listagem-vazia">Nenhuma vigilância atribuída.</td></tr>';
    return;
  }

  if (!agruparPorData) {
    tbody.innerHTML = vigilancias.map(vigilancia => renderizarLinhaListagem(vigilancia)).join('');
    return;
  }

  const gruposPorData = new Map();
  vigilancias.forEach(vigilancia => {
    const data = vigilancia.data || '';
    if (!gruposPorData.has(data)) gruposPorData.set(data, []);
    gruposPorData.get(data).push(vigilancia);
  });
  tbody.innerHTML = [...gruposPorData.entries()].sort(([dataA], [dataB]) => dataA.localeCompare(dataB)).map(([data, grupo]) => `
    <tr class="listagem-grupo-data"><th colspan="5">${data ? `Dia ${formatarData(data)}` : 'Data não indicada'}</th></tr>
    ${grupo.map(vigilancia => renderizarLinhaListagem(vigilancia, false)).join('')}
  `).join('');
}

function preencherListagemPorDias(listagem) {
  const dias = new Map();
  [...listagem.vigilantes, ...listagem.suplentes].forEach(vigilancia => {
    const data = vigilancia.data || '';
    if (!dias.has(data)) dias.set(data, { vigilantes: [], suplentes: [] });
    dias.get(data)[vigilancia.tipo === 'suplente' ? 'suplentes' : 'vigilantes'].push(vigilancia);
  });

  const cabecalhoTabela = '<thead><tr><th>Exame</th><th>Horário</th><th>Sala</th><th>Professor</th><th>Assinatura</th></tr></thead>';
  const renderizarTabela = vigilancia => vigilancia.length
    ? vigilancia.map(item => renderizarLinhaListagem(item, false)).join('')
    : '<tr><td colspan="5" class="listagem-vazia">Nenhuma vigilância atribuída neste dia.</td></tr>';

  document.getElementById('listagem-dias-paginados').innerHTML = [...dias.entries()]
    .sort(([dataA], [dataB]) => dataA.localeCompare(dataB))
    .map(([data, grupos]) => `
      <article class="listagem-dia-pagina listagem-view-assinaturas">
        <h2>${data ? `Dia ${formatarData(data)}` : 'Data não indicada'}</h2>
        <section class="listagem-folha">
          <h3>Vigilantes</h3>
          <div class="table-container"><table>${cabecalhoTabela}<tbody>${renderizarTabela(grupos.vigilantes)}</tbody></table></div>
        </section>
        <section class="listagem-folha listagem-folha-suplentes">
          <h3>Suplentes</h3>
          <div class="table-container"><table>${cabecalhoTabela}<tbody>${renderizarTabela(grupos.suplentes)}</tbody></table></div>
        </section>
      </article>
    `).join('');
}

function preencherEstatisticasListagem(listagem) {
  const estatisticas = listagem.estatisticas;
  document.getElementById('cartoes-estatisticas-listagem').innerHTML = [
    ['Exames', estatisticas.exames],
    ['Salas', estatisticas.salas],
    ['Vigilâncias', estatisticas.total],
    ['Docentes envolvidos', estatisticas.docentes],
    ['Média por docente', estatisticas.media_por_docente]
  ].map(([titulo, valor]) => `<div class="stat-card"><h3>${titulo}</h3><p>${valor}</p></div>`).join('');

  const tbody = document.getElementById('tabela-estatisticas-docentes');
  if (listagem.por_docente.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="listagem-vazia">Nenhuma vigilância atribuída.</td></tr>';
    return;
  }
  tbody.innerHTML = listagem.por_docente.map(docente => `
    <tr>
      <td>${escaparHtml(docente.professor_nome)}<small>(${docente.professor_grupo} · ${escaparHtml(docente.professor_disciplina || '')})</small></td>
      <td><strong>${docente.vigilancias}</strong></td>
      <td>${docente.como_vigilante}</td>
      <td>${docente.como_suplente}</td>
    </tr>
  `).join('');
}

let listagemAtual = null;
let listagemAgrupadaPorDias = false;

function selecionarVistaListagem(vista) {
  const conteudo = document.getElementById('conteudo-listagem');
  conteudo.classList.toggle('vista-assinaturas', vista === 'assinaturas');
  conteudo.classList.toggle('vista-exames', vista === 'exames');
  document.querySelectorAll('.listagem-tab').forEach(tab => {
    tab.classList.toggle('active', tab.dataset.listagemView === vista);
  });
  document.querySelectorAll('.listagem-view-assinaturas, .listagem-view-estatisticas, .listagem-view-exames').forEach(secao => {
    secao.hidden = secao.classList.contains(`listagem-view-${vista}`) === false;
  });
  document.querySelectorAll('.listagem-assinaturas-normal').forEach(secao => {
    secao.hidden = vista !== 'assinaturas' || listagemAgrupadaPorDias;
  });
  document.getElementById('listagem-dias-paginados').hidden = vista !== 'assinaturas' || !listagemAgrupadaPorDias;
}

let vistaAntesImprimirExames = null;

document.getElementById('btn-imprimir-exames-listagem').addEventListener('click', () => {
  if (!examesData.length) return;
  const ordenados = [...examesData].sort((a, b) =>
    String(a.data).localeCompare(String(b.data)) ||
    String(a.hora_inicio).localeCompare(String(b.hora_inicio)) ||
    String(a.codigo).localeCompare(String(b.codigo), 'pt-PT', { numeric: true })
  );
  document.getElementById('tabela-listagem-exames').innerHTML = ordenados.map(exame => `
    <tr>
      <td><strong>${escaparHtml(exame.codigo)}</strong></td>
      <td>${escaparHtml(exame.disciplina)}</td>
      <td>${escaparHtml(exame.numero_grupo)}</td>
      <td>${escaparHtml(exame.fase)}.ª fase</td>
      <td>${[['EE', exame.ee], ['SP', exame.sp], ['NE', exame.ne]].filter(([, ativo]) => ativo).map(([nome]) => nome).join(', ') || '—'}</td>
      <td>${formatarData(exame.data)}</td>
      <td>${escaparHtml(exame.hora_inicio)}${exame.hora_fim ? `–${escaparHtml(exame.hora_fim)}` : ''}</td>
    </tr>
  `).join('');
  document.getElementById('listagem-exames-total').textContent = `${ordenados.length} exame(s) nacional(is) inserido(s).`;

  vistaAntesImprimirExames = {
    vista: document.querySelector('.listagem-tab.active')?.dataset.listagemView || 'assinaturas',
    titulo: document.getElementById('listagem-titulo-documento').textContent,
    subtitulo: document.getElementById('listagem-data-titulo').textContent
  };
  document.getElementById('listagem-titulo-documento').textContent = 'Lista de exames nacionais';
  document.getElementById('listagem-data-titulo').textContent = 'Todos os exames inseridos';
  document.getElementById('conteudo-listagem').hidden = false;
  selecionarVistaListagem('exames');
  window.print();
});

window.addEventListener('afterprint', () => {
  if (!vistaAntesImprimirExames) return;
  document.getElementById('listagem-titulo-documento').textContent = vistaAntesImprimirExames.titulo;
  document.getElementById('listagem-data-titulo').textContent = vistaAntesImprimirExames.subtitulo;
  selecionarVistaListagem(vistaAntesImprimirExames.vista);
  vistaAntesImprimirExames = null;
});

async function carregarDiasListagemVigilancias() {
  const selectData = document.getElementById('listagem-data');
  const selectProfessor = document.getElementById('listagem-professor');
  const btnConsultar = document.getElementById('btn-carregar-listagem');
  const btnImprimir = document.getElementById('btn-imprimir-listagem');

  selectData.innerHTML = '<option value="">Selecione um dia</option>';
  selectProfessor.innerHTML = '<option value="">Todos os docentes</option>';
  selectData.disabled = true;
  selectProfessor.disabled = true;
  btnConsultar.disabled = true;
  btnImprimir.disabled = true;

  try {
    const dias = await api('/api/listagens-vigilancias/dias');
    if (!dias.length) {
      mostrarResultado('resultado-listagem', 'Ainda não existem vigilâncias atribuídas.', 'erro');
      return;
    }

    const diasOrdenados = [...dias].sort((a, b) => b.localeCompare(a));
    selectData.disabled = false;
    selectProfessor.disabled = false;
    btnConsultar.disabled = false;
    selectData.innerHTML = '<option value="">Selecione um dia</option>' +
      diasOrdenados.map(data => `<option value="${data}">${formatarData(data)}</option>`).join('');
    selectData.value = diasOrdenados[0];
    atualizarControlosPeriodoListagem();
    await carregarListagemVigilancias();
  } catch (erro) {
    mostrarResultado('resultado-listagem', '❌ ' + erro.message, 'erro');
  }
}

function popularSelectDocentesListagem(listagem) {
  const selectProfessor = document.getElementById('listagem-professor');
  const professores = [...(listagem.por_docente || [])].sort((a, b) => a.professor_nome.localeCompare(b.professor_nome));
  const professorAtual = selectProfessor.value;

  selectProfessor.innerHTML = '<option value="">Todos os docentes</option>' +
    professores.map(docente => `<option value="${docente.professor_id}">${escaparHtml(docente.professor_nome)}</option>`).join('');

  if (professorAtual && professores.some(docente => String(docente.professor_id) === String(professorAtual))) {
    selectProfessor.value = professorAtual;
  } else {
    selectProfessor.value = '';
  }
}

async function carregarListagemVigilancias() {
  const periodo = document.getElementById('listagem-periodo').value;
  const data = document.getElementById('listagem-data').value;
  const dataInicio = document.getElementById('listagem-data-inicio').value;
  const dataFim = document.getElementById('listagem-data-fim').value;
  const professorId = document.getElementById('listagem-professor').value;

  if (periodo === 'dia' && !data) {
    mostrarResultado('resultado-listagem', 'Selecione o dia que pretende listar.', 'erro');
    return;
  }
  if (periodo === 'intervalo' && (!dataInicio || !dataFim || dataInicio > dataFim)) {
    mostrarResultado('resultado-listagem', 'Indique um intervalo de datas válido.', 'erro');
    return;
  }

  try {
    const params = new URLSearchParams({ periodo });
    if (periodo === 'dia') params.set('data', data);
    if (periodo === 'intervalo') {
      params.set('dataInicio', dataInicio);
      params.set('dataFim', dataFim);
    }
    if (professorId) params.set('professorId', professorId);

    const listagem = await api(`/api/listagens-vigilancias?${params.toString()}`);
    listagemAtual = listagem;
    const tituloPeriodo = periodo === 'todos' ? 'Todos os dias' : periodo === 'dia' ? formatarData(data) : `${formatarData(dataInicio)} a ${formatarData(dataFim)}`;
    document.getElementById('listagem-data-titulo').textContent = tituloPeriodo;

    popularSelectDocentesListagem(listagem);
    listagemAgrupadaPorDias = periodo === 'todos' && !professorId;
    if (listagemAgrupadaPorDias) {
      preencherListagemPorDias(listagem);
    } else {
      document.getElementById('listagem-dias-paginados').innerHTML = '';
      preencherTabelaListagem('tabela-listagem-vigilantes', listagem.vigilantes);
      preencherTabelaListagem('tabela-listagem-suplentes', listagem.suplentes);
    }
    preencherEstatisticasListagem(listagem);
    const vistaAtiva = document.querySelector('.listagem-tab.active')?.dataset.listagemView || 'assinaturas';
    selecionarVistaListagem(vistaAtiva);
    document.getElementById('conteudo-listagem').hidden = false;
    document.getElementById('btn-imprimir-listagem').disabled = false;
    document.getElementById('btn-enviar-listagem-email').disabled = listagem.vigilantes.length + listagem.suplentes.length === 0;

    const total = listagem.vigilantes.length + listagem.suplentes.length;
    if (total === 0) {
      mostrarResultado('resultado-listagem', `Nenhuma vigilância encontrada para ${tituloPeriodo}${professorId ? ' para o docente selecionado' : ''}.`, 'erro');
      return;
    }

    const docenteLabel = professorId ? ` para ${listagem.por_docente[0]?.professor_nome || 'o docente selecionado'}` : '';
    mostrarResultado('resultado-listagem', `${total} vigilância(s) encontrada(s) para ${tituloPeriodo}${docenteLabel}.`, 'sucesso');
  } catch (erro) {
    mostrarResultado('resultado-listagem', '❌ ' + erro.message, 'erro');
  }
}

function atualizarControlosPeriodoListagem() {
  const periodo = document.getElementById('listagem-periodo').value;
  const eDia = periodo === 'dia';
  const eIntervalo = periodo === 'intervalo';
  document.getElementById('listagem-dia-control').hidden = !eDia;
  document.getElementById('listagem-intervalo-control').hidden = !eIntervalo;
}

async function carregarConfiguracoesEmail() {
  try {
    const config = await api('/api/configuracoes/email');
    document.getElementById('smtp-host').value = config.host || '';
    document.getElementById('smtp-port').value = config.port || 587;
    document.getElementById('smtp-user').value = config.user || '';
    document.getElementById('smtp-from').value = config.from || '';
    document.getElementById('smtp-secure').value = String(Boolean(config.secure));
    document.getElementById('smtp-password').value = '';
    document.getElementById('smtp-password').placeholder = config.hasPassword ? 'Configurada; deixe em branco para manter' : 'Introduza a palavra-passe SMTP';
    atualizarEstadoEnvioEmail(config.enabled);
    mostrarResultado('resultado-configuracoes-email', config.hasPassword ? 'Configuração carregada. A palavra-passe está guardada.' : 'Preencha os dados do servidor SMTP para ativar o envio.', 'sucesso');
  } catch (erro) {
    mostrarResultado('resultado-configuracoes-email', erro.message, 'erro');
  }
}

function atualizarEstadoEnvioEmail(ativo) {
  const botao = document.getElementById('btn-alternar-envio-email');
  botao.disabled = false;
  botao.textContent = ativo ? 'Desativar envio' : 'Ativar envio';
  botao.classList.toggle('btn-danger', ativo);
  botao.classList.toggle('btn-primary', !ativo);
  document.getElementById('estado-envio-email').textContent = ativo
    ? 'Envio de emails ativo.'
    : 'Envio de emails desativado. Os emails não serão enviados até voltar a ativá-lo.';
  botao.dataset.enabled = String(ativo);
}

document.getElementById('btn-alternar-envio-email').addEventListener('click', async event => {
  const botao = event.currentTarget;
  const ativo = botao.dataset.enabled !== 'true';
  botao.disabled = true;
  try {
    const resultado = await api('/api/configuracoes/email/estado', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: ativo })
    });
    atualizarEstadoEnvioEmail(resultado.enabled);
    mostrarResultado('resultado-configuracoes-email', resultado.enabled ? 'Envio de emails ativado.' : 'Envio de emails desativado.', 'sucesso');
  } catch (erro) {
    botao.disabled = false;
    mostrarResultado('resultado-configuracoes-email', erro.message, 'erro');
  }
});

document.getElementById('form-configuracoes-email').addEventListener('submit', async event => {
  event.preventDefault();
  const botao = event.submitter;
  if (botao) botao.disabled = true;
  try {
    const config = await api('/api/configuracoes/email', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: document.getElementById('smtp-host').value.trim(),
        port: Number(document.getElementById('smtp-port').value),
        user: document.getElementById('smtp-user').value.trim(),
        password: document.getElementById('smtp-password').value,
        from: document.getElementById('smtp-from').value.trim(),
        secure: document.getElementById('smtp-secure').value === 'true'
      })
    });
    document.getElementById('smtp-password').value = '';
    document.getElementById('smtp-password').placeholder = config.hasPassword ? 'Configurada; deixe em branco para manter' : 'Introduza a palavra-passe SMTP';
    atualizarEstadoEnvioEmail(config.enabled);
    mostrarResultado('resultado-configuracoes-email', 'Configurações guardadas com sucesso.', 'sucesso');
  } catch (erro) {
    mostrarResultado('resultado-configuracoes-email', erro.message, 'erro');
  } finally {
    if (botao) botao.disabled = false;
  }
});

document.getElementById('btn-testar-smtp').addEventListener('click', async event => {
  const botao = event.currentTarget;
  botao.disabled = true;
  botao.textContent = 'A testar…';
  try {
    const resultado = await api('/api/configuracoes/email/testar', { method: 'POST' });
    mostrarResultado('resultado-configuracoes-email', resultado.mensagem, 'sucesso');
  } catch (erro) {
    mostrarResultado('resultado-configuracoes-email', erro.message, 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = 'Testar ligação';
  }
});
document.getElementById('btn-carregar-listagem').addEventListener('click', carregarListagemVigilancias);
document.getElementById('listagem-periodo').addEventListener('change', () => { atualizarControlosPeriodoListagem(); carregarListagemVigilancias(); });
document.getElementById('listagem-data').addEventListener('change', carregarListagemVigilancias);
document.getElementById('listagem-data-inicio').addEventListener('change', carregarListagemVigilancias);
document.getElementById('listagem-data-fim').addEventListener('change', carregarListagemVigilancias);
document.getElementById('listagem-professor').addEventListener('change', carregarListagemVigilancias);
document.getElementById('btn-imprimir-listagem').addEventListener('click', () => window.print());
document.getElementById('btn-enviar-listagem-email').addEventListener('click', async () => {
  const periodo = document.getElementById('listagem-periodo').value;
  const corpo = { periodo };
  if (periodo === 'dia') corpo.data = document.getElementById('listagem-data').value;
  if (periodo === 'intervalo') {
    corpo.dataInicio = document.getElementById('listagem-data-inicio').value;
    corpo.dataFim = document.getElementById('listagem-data-fim').value;
  }
  const professorId = document.getElementById('listagem-professor').value;
  if (professorId) corpo.professorId = professorId;

  const botao = document.getElementById('btn-enviar-listagem-email');
  botao.disabled = true;
  botao.textContent = 'A enviar…';
  try {
    const resultado = await api('/api/listagens-vigilancias/enviar-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo)
    });
    const partes = [`Enviados: ${resultado.enviados}`];
    if (resultado.semEmail) partes.push(`sem email: ${resultado.semEmail}`);
    if (resultado.falhas) partes.push(`falhas: ${resultado.falhas}`);
    mostrarResultado('resultado-listagem', `Envio concluído. ${partes.join(' · ')}.`, resultado.falhas ? 'erro' : 'sucesso');
  } catch (erro) {
    mostrarResultado('resultado-listagem', '❌ ' + erro.message, 'erro');
  } finally {
    botao.textContent = '✉️ Enviar serviço por email';
    botao.disabled = !listagemAtual || !(listagemAtual.vigilantes.length + listagemAtual.suplentes.length);
  }
});
document.querySelectorAll('.listagem-tab').forEach(tab => {
  tab.addEventListener('click', () => selecionarVistaListagem(tab.dataset.listagemView));
});

function atualizarSelectExames(exames) {
  const selectAtribuicao = document.getElementById('select-exame-atribuicao');
  const selectVigilancias = document.getElementById('select-exame-vigilancias');

  const opcoes = exames.map(ex => {
    const opcoesAtivas = [
      ex.ee && 'EE ✕',
      ex.sp && 'SP ✕',
      ex.ne && 'NE ✕'
    ].filter(Boolean);
    const sufixo = opcoesAtivas.length ? ` — ${opcoesAtivas.join(', ')}` : '';
    return `<option value="${ex.id}">${ex.codigo} — ${ex.disciplina} (${ex.fase}ª Fase, ${formatarData(ex.data)})${sufixo}</option>`;
  }).join('');

  selectAtribuicao.innerHTML = '<option value="">— Selecionar exame —</option>' + opcoes;
  selectVigilancias.innerHTML = '<option value="">— Selecionar exame —</option>' + opcoes;
}

async function apagarExame(id) {
  if (!confirm('Tem a certeza que deseja apagar este exame?')) return;
  try {
    await api('/api/exames/' + id, { method: 'DELETE' });
    mostrarToast('Exame apagado.', 'sucesso');
    carregarExames();
    carregarEstatisticas();
    document.getElementById('atribuicao-conteudo').style.display = 'none';
    document.getElementById('vigilancias-conteudo').style.display = 'none';
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

// ==================== SALAS ====================

document.getElementById('form-sala').addEventListener('submit', async (e) => {
  e.preventDefault();

  const sala = {
    nome: document.getElementById('sala-nome').value.trim(),
    capacidade: parseInt(document.getElementById('sala-capacidade').value)
  };

  try {
    await api('/api/salas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sala)
    });
    mostrarToast('Sala adicionada com sucesso!', 'sucesso');
    e.target.reset();
    carregarSalas();
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

async function carregarSalas() {
  try {
    const salas = await api('/api/salas');
    const tbody = document.getElementById('tabela-salas');
    tbody.innerHTML = '';

    if (salas.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:#999;">Nenhuma sala registada.</td></tr>';
      return;
    }

    salas.forEach(s => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${s.nome}</td>
        <td>${s.capacidade}</td>
        <td><button class="btn-danger btn-small" onclick="apagarSala(${s.id})">🗑️</button></td>
      `;
      tbody.appendChild(tr);
    });

  } catch (erro) {
    console.error('Erro ao carregar salas:', erro);
  }
}

async function apagarSala(id) {
  if (!confirm('Tem a certeza que deseja apagar esta sala?')) return;
  try {
    await api('/api/salas/' + id, { method: 'DELETE' });
    mostrarToast('Sala apagada.', 'sucesso');
    carregarSalas();
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

// ==================== ATRIBUIÇÃO DE SALAS ====================

document.getElementById('select-exame-atribuicao').addEventListener('change', async (e) => {
  const exameId = e.target.value;
  const conteudo = document.getElementById('atribuicao-conteudo');
  const resumo = document.getElementById('resumo-exame-atribuicao');

  if (!exameId) {
    conteudo.style.display = 'none';
    resumo.hidden = true;
    return;
  }

  conteudo.style.display = 'block';
  const exame = examesData.find(item => String(item.id) === String(exameId));
  if (exame) {
    resumo.hidden = false;
    resumo.innerHTML = `<strong>${escaparHtml(exame.codigo)} — ${escaparHtml(exame.disciplina)}</strong><span>${formatarData(exame.data)} · ${exame.hora_inicio}${exame.hora_fim ? `–${exame.hora_fim}` : ''} · ${exame.fase}ª Fase</span>`;
  }
  await Promise.all([
    carregarSalasDisponiveis(exameId),
    carregarSalasAtribuidas(exameId)
  ]);
});

document.getElementById('btn-atribuir-salas-selecionadas').addEventListener('click', async () => {
  const exameId = document.getElementById('select-exame-atribuicao').value;
  const salasSelecionadas = [...document.querySelectorAll('.sala-disponivel:checked')]
    .map(checkbox => Number(checkbox.value));

  if (!exameId || salasSelecionadas.length === 0) {
    mostrarToast('Selecione pelo menos uma sala.', 'erro');
    return;
  }

  const resultados = await Promise.allSettled(salasSelecionadas.map(salaId => api(`/api/exames/${exameId}/salas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ salaId })
  })));
  const atribuidas = resultados.filter(resultado => resultado.status === 'fulfilled').length;
  if (atribuidas > 0) mostrarToast(`${atribuidas} sala(s) atribuída(s) ao exame.`, 'sucesso');
  if (atribuidas < salasSelecionadas.length) mostrarToast('Algumas salas não puderam ser atribuídas. Consulte os conflitos no Dashboard.', 'erro');
  await Promise.all([
    carregarSalasDisponiveis(exameId),
    carregarSalasAtribuidas(exameId)
  ]);
});

document.getElementById('btn-selecionar-todas-salas').addEventListener('click', (e) => {
  const caixas = [...document.querySelectorAll('.sala-disponivel')];
  const selecionar = caixas.some(caixa => !caixa.checked);
  caixas.forEach(caixa => { caixa.checked = selecionar; });
  atualizarEstadoSelecaoSalas();
  e.currentTarget.textContent = selecionar ? 'Limpar seleção' : 'Selecionar todas';
});

document.getElementById('lista-salas-disponiveis').addEventListener('change', atualizarEstadoSelecaoSalas);

function atualizarEstadoSelecaoSalas() {
  const selecionadas = document.querySelectorAll('.sala-disponivel:checked').length;
  const botao = document.getElementById('btn-atribuir-salas-selecionadas');
  botao.disabled = selecionadas === 0;
  botao.textContent = selecionadas > 0 ? `🔗 Atribuir ${selecionadas} selecionada(s)` : '🔗 Atribuir selecionadas';
}

function renderizarSalasDisponiveis(salas) {
  const lista = document.getElementById('lista-salas-disponiveis');
  document.getElementById('contador-salas-disponiveis').textContent = `${salas.length} ${salas.length === 1 ? 'disponível' : 'disponíveis'}`;
  if (salas.length === 0) {
    lista.innerHTML = '<p class="assignment-empty">Não existem salas livres neste horário.</p>';
    atualizarEstadoSelecaoSalas();
    return;
  }
  lista.innerHTML = salas.map(sala => `
    <label class="room-selection-item">
      <input type="checkbox" class="sala-disponivel" value="${sala.id}">
      <span><strong>${escaparHtml(sala.nome)}</strong><small>${sala.capacidade} lugares</small></span>
    </label>
  `).join('');
  atualizarEstadoSelecaoSalas();
}

async function carregarSalasAtribuidas(exameId) {
  try {
    const salas = await api(`/api/exames/${exameId}/salas`);
    const tbody = document.getElementById('tabela-salas-atribuidas');
    document.getElementById('contador-salas-atribuidas').textContent = `${salas.length} sala${salas.length === 1 ? '' : 's'}`;
    tbody.innerHTML = '';

    if (salas.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:#999;">Nenhuma sala atribuída a este exame.</td></tr>';
      return;
    }

    salas.forEach(s => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${s.nome}</td>
        <td>${s.capacidade}</td>
        <td><button class="btn-danger btn-small" onclick="removerSalaExame(${exameId}, ${s.exame_sala_id})">🗑️</button></td>
      `;
      tbody.appendChild(tr);
    });
  } catch (erro) {
    console.error('Erro ao carregar salas atribuídas:', erro);
  }
}

let exameEmEdicao = null;

async function abrirModalEditarExame(id) {
  try {
    const exame = await api('/api/exames/' + id);
    exameEmEdicao = id;
    document.getElementById('editar-exame-codigo').value = exame.codigo;
    document.getElementById('editar-exame-disciplina').value = exame.disciplina;
    document.getElementById('editar-exame-grupo').value = exame.numero_grupo;
    document.getElementById('editar-exame-fase').value = exame.fase;
    document.getElementById('editar-exame-ee').checked = Boolean(exame.ee);
    document.getElementById('editar-exame-sp').checked = Boolean(exame.sp);
    document.getElementById('editar-exame-ne').checked = Boolean(exame.ne);
    document.getElementById('editar-exame-data').value = exame.data;
    document.getElementById('editar-exame-hora-inicio').value = exame.hora_inicio;
    document.getElementById('editar-exame-hora-fim').value = exame.hora_fim || '';
    document.getElementById('modal-editar-exame').classList.add('show');
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

function fecharModalEditarExame() {
  document.getElementById('modal-editar-exame').classList.remove('show');
  exameEmEdicao = null;
}

document.getElementById('form-editar-exame').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!exameEmEdicao) return;

  const exame = {
    codigo: document.getElementById('editar-exame-codigo').value.trim(),
    disciplina: document.getElementById('editar-exame-disciplina').value.trim(),
    numero_grupo: parseInt(document.getElementById('editar-exame-grupo').value),
    fase: parseInt(document.getElementById('editar-exame-fase').value),
    ee: document.getElementById('editar-exame-ee').checked,
    sp: document.getElementById('editar-exame-sp').checked,
    ne: document.getElementById('editar-exame-ne').checked,
    data: document.getElementById('editar-exame-data').value,
    hora_inicio: document.getElementById('editar-exame-hora-inicio').value,
    hora_fim: document.getElementById('editar-exame-hora-fim').value
  };

  try {
    await api('/api/exames/' + exameEmEdicao, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(exame)
    });
    fecharModalEditarExame();
    mostrarToast('Exame atualizado com sucesso!', 'sucesso');
    await carregarExames();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

document.getElementById('modal-editar-exame').addEventListener('click', (e) => {
  if (e.target === document.getElementById('modal-editar-exame')) fecharModalEditarExame();
});

async function carregarSalasDisponiveis(exameId) {
  try {
    const salas = await api(`/api/exames/${exameId}/salas-disponiveis`);
    renderizarSalasDisponiveis(salas);
  } catch (erro) {
    console.error('Erro ao carregar salas disponíveis:', erro);
  }
}

async function removerSalaExame(exameId, exameSalaId) {
  if (!confirm('Tem a certeza que deseja remover esta sala do exame?')) return;
  try {
    await api(`/api/exames/${exameId}/salas/${exameSalaId}`, { method: 'DELETE' });
    mostrarToast('Sala removida do exame.', 'sucesso');
    await Promise.all([
      carregarSalasDisponiveis(exameId),
      carregarSalasAtribuidas(exameId)
    ]);
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

// ==================== VIGILÂNCIAS ====================

document.getElementById('select-exame-vigilancias').addEventListener('change', async (e) => {
  const exameId = e.target.value;
  const conteudo = document.getElementById('vigilancias-conteudo');

  if (!exameId) {
    conteudo.style.display = 'none';
    return;
  }

  conteudo.style.display = 'block';
  document.getElementById('resultado-distribuicao').textContent = '';
  document.getElementById('resultado-distribuicao').className = 'resultado';
  document.getElementById('resultado-vigilancia-manual').textContent = '';
  document.getElementById('resultado-vigilancia-manual').className = 'resultado';
  await carregarVigilancias(exameId);
  await Promise.all([
    carregarSalasParaVigilancia(exameId),
    carregarProfessoresParaVigilancia(exameId)
  ]);
  atualizarResumoVigilancias();
  atualizarResumoExameVigilancias(exameId);
});

// Atribuição manual de vigilância
document.getElementById('form-vigilancia-manual').addEventListener('submit', async (e) => {
  e.preventDefault();

  const exameId = document.getElementById('select-exame-vigilancias').value;
  const exameSalaId = document.getElementById('select-sala-vigilancia').value;
  const professorId = document.getElementById('select-professor-vigilancia').value;
  const tipo = document.getElementById('select-tipo-vigilancia').value;

  if (!exameId || !exameSalaId || !professorId) {
    mostrarResultado('resultado-vigilancia-manual', '❌ Selecione uma sala e um professor.', 'erro');
    return;
  }

  try {
    await api(`/api/exames/${exameId}/vigilancias`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        exameSalaId: parseInt(exameSalaId),
        professorId: parseInt(professorId),
        tipo
      })
    });
    mostrarResultado('resultado-vigilancia-manual', '✅ Vigilância atribuída manualmente!', 'sucesso');
    mostrarToast('Vigilância atribuída manualmente!', 'sucesso');
    e.target.reset();
    document.getElementById('select-tipo-vigilancia').value = 'vigilante_1';
    await Promise.all([
      carregarVigilancias(exameId),
      carregarSalasParaVigilancia(exameId),
      carregarProfessoresParaVigilancia(exameId)
    ]);
    carregarEstatisticas();
  } catch (erro) {
    mostrarResultado('resultado-vigilancia-manual', '❌ ' + erro.message, 'erro');
    mostrarToast(erro.message, 'erro');
    mostrarToast('❌ CONFLITO DETECTADO:\n\n' + erro.message, 'erro');
  }
});

async function carregarSalasParaVigilancia(exameId) {
  try {
    const salas = await api(`/api/exames/${exameId}/salas`);
    const select = document.getElementById('select-sala-vigilancia');
    select.innerHTML = '<option value="">— Selecionar sala —</option>' +
      salas.map(s => {
        const ocupadas = (window.vigilanciasData || []).filter(v => v.exame_sala_id === s.exame_sala_id).length;
        return `<option value="${s.exame_sala_id}">${escaparHtml(s.nome)} · ${ocupadas}/3 funções (${s.capacidade} lugares)</option>`;
      }).join('');
    atualizarFuncaoManual();
  } catch (erro) {
    console.error('Erro ao carregar salas para vigilância:', erro);
  }
}

async function carregarProfessoresParaVigilancia(exameId) {
  try {
    if (!exameId) {
      return;
    }
    
    // Buscar detalhes do exame para obter o grupo disciplinar
    const exame = await api(`/api/exames/${exameId}`);
    const professores = await api('/api/professores');
    
    // Filtrar professores que não pertencem ao grupo disciplinar do exame
    const numeroGrupoExame = parseInt(exame.numero_grupo);
    const professoresFiltrados = professores.filter(p =>
      (parseInt(p.numero_grupo) !== numeroGrupoExame || parseInt(p.numero_grupo) === 910) &&
      Number(p.disponivel) !== 0
    );
    
    const select = document.getElementById('select-professor-vigilancia');
    select.innerHTML = '<option value="">— Selecionar professor —</option>' +
      professoresFiltrados.map(p => `<option value="${p.id}">${escaparHtml(p.nome)} · Grupo ${p.numero_grupo}${p.cargo_nome ? ` · ${escaparHtml(p.cargo_nome)}` : ''}</option>`).join('');
  } catch (erro) {
    console.error('Erro ao carregar professores para vigilância:', erro);
  }
}
document.getElementById('select-sala-vigilancia').addEventListener('change', atualizarFuncaoManual);
document.getElementById('select-tipo-vigilancia').addEventListener('change', atualizarFuncaoManual);

function atualizarFuncaoManual() {
  const salaId = Number(document.getElementById('select-sala-vigilancia').value);
  const tipo = document.getElementById('select-tipo-vigilancia').value;
  const existe = salaId && (window.vigilanciasData || []).some(v => v.exame_sala_id === salaId && v.tipo === tipo);
  const botao = document.querySelector('#form-vigilancia-manual button[type="submit"]');
  botao.disabled = Boolean(existe);
  botao.textContent = existe ? 'Função já preenchida' : '➕ Atribuir';
}

function atualizarResumoExameVigilancias(exameId) {
  const exame = examesData.find(item => String(item.id) === String(exameId));
  const resumo = document.getElementById('resumo-exame-vigilancias');
  if (!exame) {
    resumo.hidden = true;
    return;
  }
  resumo.hidden = false;
  resumo.innerHTML = `<strong>${escaparHtml(exame.codigo)} — ${escaparHtml(exame.disciplina)}</strong><span>${formatarData(exame.data)} · ${exame.hora_inicio}${exame.hora_fim ? `–${exame.hora_fim}` : ''} · Grupo ${exame.numero_grupo}</span>`;
}

document.getElementById('btn-distribuir').addEventListener('click', async () => {
  const exameId = document.getElementById('select-exame-vigilancias').value;
  if (!exameId) return;

  if (!confirm('Deseja preencher automaticamente apenas as funções de vigilância ainda em falta? As vigilâncias existentes serão preservadas.')) return;

  try {
    const resultado = await api(`/api/exames/${exameId}/distribuir`, { method: 'POST' });
    mostrarResultado(
      'resultado-distribuicao',
      `✅ Vigilâncias atualizadas: ${resultado.vigilancias_adicionadas} atribuídas e ${resultado.vigilancias_preservadas} preservadas.`,
      'sucesso'
    );
    mostrarToast('Vigilâncias distribuídas com sucesso!', 'sucesso');
    await Promise.all([
      carregarVigilancias(exameId),
      carregarSalasParaVigilancia(exameId),
      carregarProfessoresParaVigilancia(exameId)
    ]);
    carregarEstatisticas();
  } catch (erro) {
    mostrarResultado('resultado-distribuicao', '❌ ' + erro.message, 'erro');
    mostrarToast(erro.message, 'erro');
  }
});

document.getElementById('btn-apagar-vigilancias').addEventListener('click', async () => {
  const exameId = document.getElementById('select-exame-vigilancias').value;
  if (!exameId) return;

  if (!confirm('Tem a certeza que deseja limpar todas as vigilâncias deste exame?')) return;

  try {
    await api(`/api/exames/${exameId}/vigilancias`, { method: 'DELETE' });
    mostrarToast('Vigilâncias limpas.', 'sucesso');
    await Promise.all([
      carregarVigilancias(exameId),
      carregarSalasParaVigilancia(exameId),
      carregarProfessoresParaVigilancia(exameId)
    ]);
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
});

async function carregarVigilancias(exameId) {
  try {
    const vigilancias = await api(`/api/exames/${exameId}/vigilancias`);
    window.vigilanciasData = vigilancias;
    const tbody = document.getElementById('tabela-vigilancias');
    tbody.innerHTML = '';

    if (vigilancias.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#999;">Nenhuma vigilância atribuída. Clique em "Distribuir Vigilâncias" ou atribua manualmente.</td></tr>';
      return;
    }

    vigilancias.forEach(v => {
      const tr = document.createElement('tr');
      const tipoBadge = v.tipo === 'vigilante_1'
        ? '<span style="background:#e3f2fd;color:#1565c0;padding:3px 10px;border-radius:12px;font-size:0.8rem;font-weight:600;">Vigilante 1</span>'
        : v.tipo === 'vigilante_2'
          ? '<span style="background:#e8f5e9;color:#2e7d32;padding:3px 10px;border-radius:12px;font-size:0.8rem;font-weight:600;">Vigilante 2</span>'
          : '<span style="background:#fff3e0;color:#e65100;padding:3px 10px;border-radius:12px;font-size:0.8rem;font-weight:600;">Suplente</span>';
      tr.innerHTML = `
        <td>${v.sala_nome}</td>
        <td>${tipoBadge}</td>
        <td>${v.professor_nome}</td>
        <td>${v.professor_grupo}</td>
        <td>${v.professor_disciplina}</td>
        <td>
          <button class="btn-secondary btn-small btn-editar-vigilancia" data-id="${v.id}">✏️</button>
          <button class="btn-danger btn-small btn-apagar-vigilancia" data-id="${v.id}">🗑️</button>
        </td>
      `;
      tbody.appendChild(tr);
    });
    atualizarFuncaoManual();
  } catch (erro) {
    console.error('Erro ao carregar vigilâncias:', erro);
  }
}

function atualizarResumoVigilancias() {
  const salas = new Set((window.vigilanciasData || []).map(v => v.exame_sala_id));
  const totalSalas = Math.max(0, document.getElementById('select-sala-vigilancia').options.length - 1);
  const completas = [...salas].filter(salaId => (window.vigilanciasData || []).filter(v => v.exame_sala_id === salaId).length === 3).length;
  const totalFuncoes = totalSalas * 3;
  const funcoesPreenchidas = (window.vigilanciasData || []).length;
  document.getElementById('resumo-vigilancias').innerHTML = `
    <span><strong>${funcoesPreenchidas}</strong> de <strong>${totalFuncoes}</strong> funções preenchidas</span>
    <span><strong>${completas}</strong> de <strong>${totalSalas}</strong> salas completas</span>
  `;
}

// Event delegation para botões de editar/apagar vigilância
document.getElementById('tabela-vigilancias').addEventListener('click', (e) => {
  const btnEditar = e.target.closest('.btn-editar-vigilancia');
  const btnApagar = e.target.closest('.btn-apagar-vigilancia');

  if (btnEditar) {
    const id = parseInt(btnEditar.dataset.id);
    const vig = (window.vigilanciasData || []).find(v => v.id === id);
    if (vig) {
      abrirModalEditarVigilancia(id, vig);
    }
  } else if (btnApagar) {
    const id = parseInt(btnApagar.dataset.id);
    apagarVigilancia(id);
  }
});

// ==================== EDITAR VIGILÂNCIA (MODAL) ====================

let vigilanciaEmEdicao = null;

function abrirModalEditarVigilancia(id, vig) {
  vigilanciaEmEdicao = id;
  document.getElementById('resultado-editar-vigilancia').textContent = '';
  document.getElementById('resultado-editar-vigilancia').className = 'resultado';

  // Preencher salas
  const exameId = document.getElementById('select-exame-vigilancias').value;
  api(`/api/exames/${exameId}/salas`).then(salas => {
    const selectSala = document.getElementById('editar-vigilancia-sala');
    selectSala.innerHTML = '<option value="">— Selecionar sala —</option>' +
      salas.map(s => `<option value="${s.exame_sala_id}">${s.nome} (${s.capacidade} lugares)</option>`).join('');
    // Selecionar a sala atual
    const salaAtual = salas.find(s => s.nome === vig.sala_nome);
    if (salaAtual) selectSala.value = salaAtual.exame_sala_id;
  });

  // Preencher professores
  Promise.all([
    api(`/api/exames/${exameId}`),
    api('/api/professores')
  ]).then(([exame, professores]) => {
    // Filtrar professores que não pertencem ao grupo disciplinar do exame
    const numeroGrupoExame = parseInt(exame.numero_grupo);
    const professoresFiltrados = professores.filter(p =>
      (parseInt(p.numero_grupo) !== numeroGrupoExame || parseInt(p.numero_grupo) === 910) &&
      Number(p.disponivel) !== 0
    );
    
    const selectProf = document.getElementById('editar-vigilancia-professor');
    selectProf.innerHTML = '<option value="">— Selecionar professor —</option>' +
      professoresFiltrados.map(p => `<option value="${p.id}">${p.nome} (Grupo ${p.numero_grupo})</option>`).join('');
    
    // Selecionar o professor atual se estiver na lista filtrada
    const profAtualId = vig.professor_id;
    const profAtualExiste = professoresFiltrados.find(p => p.id === profAtualId);
    if (profAtualExiste) {
      selectProf.value = profAtualId;
    }
  });

  // Selecionar o tipo atual
  document.getElementById('editar-vigilancia-tipo').value = vig.tipo;

  // Verificar conflitos quando seleciona um professor no modal
  const selectProfModal = document.getElementById('editar-vigilancia-professor');
  selectProfModal.onchange = async (e) => {
    const professorIdNovo = e.target.value;
    if (!professorIdNovo) return;
    
    try {
      const exameId = document.getElementById('select-exame-vigilancias').value;
      const exame = await api(`/api/exames/${exameId}`);
      const vigilancias = await api(`/api/exames/${exameId}/vigilancias`);
      const professores = await api('/api/professores');
      
      const professorSelecionado = professores.find(p => p.id == professorIdNovo);
      
      // Verificar se professor já está atribuído a esta sala (exceto a vigilância que está sendo editada)
      const exameSalaId = document.getElementById('editar-vigilancia-sala').value;
      if (exameSalaId) {
        const jaAtribuido = vigilancias.find(v => v.professor_id == professorIdNovo && v.exame_sala_id == exameSalaId && v.id != vigilanciaEmEdicao);
        if (jaAtribuido) {
          mostrarToast(`⚠️ CONFLITO: ${professorSelecionado.nome} já está atribuído a esta sala.`, 'erro');
          return;
        }
      }
      
      // Verificar se professor tem vigilância no mesmo dia
      const vigilanciasMesmoDia = vigilancias.filter(v => v.professor_id == professorIdNovo && v.id != vigilanciaEmEdicao);
      if (vigilanciasMesmoDia.length > 0) {
        const msg = `⚠️ CONFLITO: ${professorSelecionado.nome} já tem vigilância no dia ${exame.data}. Verifique o período para evitar conflitos.`;
        mostrarToast(msg, 'erro');
      }
    } catch (erro) {
      console.error('Erro ao verificar conflitos no modal:', erro);
    }
  };

  document.getElementById('modal-editar-vigilancia').classList.add('show');
}

function fecharModalEditarVigilancia() {
  document.getElementById('modal-editar-vigilancia').classList.remove('show');
  vigilanciaEmEdicao = null;
}

document.getElementById('form-editar-vigilancia').addEventListener('submit', async (e) => {
  e.preventDefault();

  if (!vigilanciaEmEdicao) return;

  const exameSalaId = document.getElementById('editar-vigilancia-sala').value;
  const professorId = document.getElementById('editar-vigilancia-professor').value;
  const tipo = document.getElementById('editar-vigilancia-tipo').value;

  if (!exameSalaId || !professorId) {
    mostrarResultado('resultado-editar-vigilancia', '❌ Selecione uma sala e um professor.', 'erro');
    return;
  }

  try {
    await api('/api/vigilancias/' + vigilanciaEmEdicao, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        exameSalaId: parseInt(exameSalaId),
        professorId: parseInt(professorId),
        tipo
      })
    });
    mostrarToast('Vigilância atualizada com sucesso!', 'sucesso');
    fecharModalEditarVigilancia();
    const exameId = document.getElementById('select-exame-vigilancias').value;
    await Promise.all([
      carregarVigilancias(exameId),
      carregarSalasParaVigilancia(exameId),
      carregarProfessoresParaVigilancia(exameId)
    ]);
    carregarEstatisticas();
  } catch (erro) {
    mostrarResultado('resultado-editar-vigilancia', '❌ ' + erro.message, 'erro');
    mostrarToast(erro.message, 'erro');
  }
});

// Fechar modal ao clicar fora
document.getElementById('modal-editar-vigilancia').addEventListener('click', (e) => {
  if (e.target === document.getElementById('modal-editar-vigilancia')) {
    fecharModalEditarVigilancia();
  }
});

async function apagarVigilancia(id) {
  if (!confirm('Tem a certeza que deseja remover esta vigilância?')) return;
  try {
    await api('/api/vigilancias/' + id, { method: 'DELETE' });
    mostrarToast('Vigilância removida.', 'sucesso');
    const exameId = document.getElementById('select-exame-vigilancias').value;
    if (exameId) {
      await Promise.all([
        carregarVigilancias(exameId),
        carregarSalasParaVigilancia(exameId),
        carregarProfessoresParaVigilancia(exameId)
      ]);
    }
    carregarEstatisticas();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

// ==================== INICIALIZAÇÃO ====================

// ==================== UTILIZADORES ====================

async function carregarUtilizadores() {
  try {
    const { users } = await api('/api/auth/users');
    document.getElementById('tabela-utilizadores').innerHTML = users.map(user => `
      <tr>
        <td>${escaparHtml(user.nome)}</td>
        <td>${escaparHtml(user.email)}</td>
        <td>${user.is_active ? '<span class="user-status active">Ativo</span>' : '<span class="user-status inactive">Inativo</span>'}</td>
        <td>${user.last_login ? escaparHtml(String(user.last_login).replace('T', ' ')) : 'Nunca'}</td>
        <td class="user-actions">${user.is_protected
          ? '<span class="user-protected">Administrador principal</span>'
          : `<button class="btn-secondary btn-small" type="button" onclick="alternarUtilizador(${user.id}, ${user.is_active ? 'false' : 'true'})">${user.is_active ? 'Desativar' : 'Ativar'}</button>
             <button class="btn-secondary btn-small" type="button" onclick="definirAdministradorPrincipal(${user.id})">Tornar principal</button>
             <button class="btn-danger btn-small" type="button" onclick="removerUtilizador(${user.id})">Remover</button>`}
          <button class="btn-secondary btn-small" type="button" onclick="redefinirSenhaUtilizador(${user.id})">Redefinir senha</button>
        </td>
      </tr>`).join('');
  } catch (erro) { console.error('Erro ao carregar utilizadores:', erro); }
}

document.getElementById('form-utilizador').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await api('/api/auth/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: document.getElementById('utilizador-nome').value, email: document.getElementById('utilizador-email').value, password: document.getElementById('utilizador-password').value })
    });
    event.target.reset();
    mostrarResultado('resultado-utilizador', 'Utilizador criado com sucesso.', 'sucesso');
    mostrarToast('Utilizador criado com sucesso.', 'sucesso');
    carregarUtilizadores();
  } catch (erro) { mostrarResultado('resultado-utilizador', erro.message, 'erro'); }
});

async function alternarUtilizador(id, isActive) {
  if (!confirm(`Pretende ${isActive ? 'ativar' : 'desativar'} este utilizador?`)) return;
  try {
    const resposta = await api('/api/auth/users/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active: isActive }) });
    mostrarToast(resposta.mensagem, 'sucesso');
    carregarUtilizadores();
  } catch (erro) { mostrarToast(erro.message, 'erro'); }
}

async function redefinirSenhaUtilizador(id) {
  const password = prompt('Indique a nova senha temporaria (minimo 8 carateres, maiuscula, minuscula, numero e simbolo):');
  if (!password) return;
  try {
    const resposta = await api('/api/auth/users/' + id + '/password', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    mostrarToast(resposta.mensagem, 'sucesso');
  } catch (erro) { mostrarToast(erro.message, 'erro'); }
}

async function removerUtilizador(id) {
  if (!confirm('Tem a certeza que pretende remover este utilizador? Esta acao nao pode ser anulada.')) return;
  try {
    const resposta = await api('/api/auth/users/' + id, { method: 'DELETE' });
    mostrarToast(resposta.mensagem, 'sucesso');
    carregarUtilizadores();
  } catch (erro) { mostrarToast(erro.message, 'erro'); }
}

async function definirAdministradorPrincipal(id) {
  if (!confirm('Pretende transferir a protecao de administrador principal para esta conta?')) return;
  try {
    const resposta = await api('/api/auth/users/' + id + '/primary', { method: 'PATCH' });
    mostrarToast(resposta.mensagem, 'sucesso');
    carregarUtilizadores();
  } catch (erro) { mostrarToast(erro.message, 'erro'); }
}

async function inicializar() {
  await Promise.all([
    carregarEstatisticas(),
    carregarCargos(),
    carregarProfessores(),
    carregarExames(),
    carregarSalas(),
    carregarUtilizadores(),
    carregarConfiguracoesEmail()
  ]);
  await carregarDiasListagemVigilancias();
}

if (accessToken) {
  fetch('/api/auth/me', { headers: { Authorization: `Bearer ${accessToken}` } })
    .then(response => response.ok ? startAuthenticatedApp() : refreshSession().then(ok => ok ? startAuthenticatedApp() : clearSession()))
    .catch(clearSession);
} else {
  showLogin();
}
