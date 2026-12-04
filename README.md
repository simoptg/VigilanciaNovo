# 🏫 Gestão de Vigilâncias — Exames Nacionais

Aplicação web para gerir e distribuir vigilâncias de professores em exames nacionais, com suporte para importação de professores a partir de ficheiros Excel, gestão de exames, salas e atribuição automática de funções.

## ✨ Funcionalidades principais

- 📥 Importação de professores a partir de ficheiro Excel
- 🧑‍🏫 Gestão de professores com nome, grupo disciplinar, disciplina, cargo e email
- ✅ Gestão da disponibilidade dos professores e registo de indisponibilidades
- 📝 Gestão de exames nacionais com código, disciplina, grupo, fase, data e horas
- 🏫 Gestão de salas e atribuição de salas a cada exame
- 🔗 Atribuição de várias salas a um exame, com indicação das salas livres e conflitos de horário
- 🛡️ Distribuição automática de vigilâncias por sala
- ⚖️ Distribuição equilibrada, com prioridade a docentes sem cargo e à menor carga histórica
- 👤 Atribuição manual de vigilantes e suplentes
- 🖨️ Listagens diárias de vigilantes e suplentes para assinatura e impressão em PDF (formato A4 vertical)
- 📅 Seleção otimizada do dia nas listagens, mostrando apenas dias com vigilâncias atribuídas
- 👤 Filtro por docente nas listagens: ver um único docente ou todos
- 📊 Estatísticas diárias de vigilâncias por docente
- ⚠️ Registo de erros e conflitos no Dashboard
- ⚠️ Validações de regras de negócio, como:
  - professores do mesmo grupo disciplinar não podem vigiar o exame
  - salas não podem ser repetidas em horários coincidentes
  - um professor não pode estar em períodos opostos no mesmo dia
  - regra EE para garantir que um dos vigilantes de cada sala pertença ao grupo 910
- 📊 Dashboard com estatísticas gerais do sistema

## 🧰 Tecnologias

- Node.js
- Express
- SQLite (via node:sqlite)
- xlsx para leitura de ficheiros Excel
- HTML, CSS e JavaScript no frontend

## 🚀 Como iniciar

### Requisitos

- [Node.js](https://nodejs.org/) versão 22 ou superior
- npm

### Instalação

```bash
npm install
```

### Execução

```bash
npm start
```

Em producao, defina uma chave longa e aleatoria no ficheiro `.env` antes de
iniciar. Nunca a guarde no Git:

```env
JWT_SECRET=cole-aqui-uma-chave-aleatoria-com-pelo-menos-32-bytes
```

Se a API tiver de ser chamada a partir de outro dominio, defina tambem
`CORS_ORIGIN` com os dominios permitidos, separados por virgulas.

Depois, abre no navegador:

- http://localhost:3000
- ou na rede local: http://<IP-do-computador>:3000

> A aplicação está configurada para ouvir em 0.0.0.0, permitindo acesso a partir da mesma rede local.

## 📊 Importação do ficheiro Excel

O ficheiro Excel pode incluir as colunas em qualquer ordem, desde que contenha os campos principais.

| Nome | Número do Grupo | Disciplina | Cargo | Email | Disponível |
|------|------------------|------------|-------|-------|------------|
| Ana Silva | 500 | Matemática | Diretor | ana@escola.pt | Sim |
| Bruno Costa | 300 | Português |  | bruno@escola.pt | Não |

### Observações

- as colunas Cargo, Email e Disponível são opcionais
- a aplicação procura automaticamente as colunas com nomes como nome, grupo, disciplina e disponível/disponibilidade
- o cargo é associado ao cargo já criado na aplicação, ignorando maiúsculas, acentos e espaços
- a coluna Disponível aceita `Sim`/`Não`, `1`/`0`, `true`/`false` ou pode ficar vazia; se não existir ou estiver vazia, o docente é importado como disponível
- no fim da importação, é apresentado o total de docentes importados como **Sim** e **Não**; se a coluna não for encontrada, a aplicação avisa que usou **Sim** por defeito
- linhas vazias ou inválidas são ignoradas

### Disponibilidade dos professores

Na lista de professores, a coluna **Disponível** pode ser alterada diretamente entre **Sim** e **Não**. O botão de gestão de indisponibilidades permite adicionar várias entradas independentes, escolhendo entre **Dia ou período** e **Exame do sistema**.

Para um dia ou período, podem ser registados:

- `2026-06-10` — indisponível durante todo o dia
- `2026-06-10 manhã` — indisponível no período da manhã
- `2026-06-10 tarde` — indisponível no período da tarde

Também é possível selecionar diretamente um exame já lançado no sistema. As entradas antigas em texto continuam a ser reconhecidas.

Professores marcados como indisponíveis, ou com uma indisponibilidade correspondente ao exame, não são usados na distribuição automática nem podem ser atribuídos manualmente.

### Listagens / Serviço de vigilâncias

No separador **Listagens**, pode consultar **um dia** (o seletor apresenta apenas dias com vigilâncias atribuídas), **todos os dias** ou um intervalo **entre datas**.

O botão **Imprimir lista de exames** gera uma listagem de todos os exames nacionais inseridos, com o logótipo da escola, código, disciplina, grupo, fase, opções, data e horário.

O seletor **Docente** permite filtrar a listagem por um único docente ou apresentar **Todos os docentes**. O filtro afeta as folhas de assinatura e as estatísticas. Nas listagens de vários dias, a data aparece em cada linha.

O sistema apresenta duas folhas separadas:

- **Vigilantes**
- **Suplentes**

Cada linha inclui o exame, horário, sala e o nome do professor, acompanhado por baixo em letras pequenas do número do grupo e da disciplina entre parêntesis — por exemplo, `(500 · Matemática A)` — além do espaço para assinatura. Use **Imprimir / Guardar PDF** e escolha **Guardar como PDF** no diálogo de impressão do navegador. A impressão é formatada para **A4 vertical** e inclui a numeração real das páginas no formato **Página X de Y**. Para evitar números duplicados, desative os cabeçalhos e rodapés automáticos do navegador.

Na vista **Estatísticas por docente**, são apresentados o total de vigilâncias do período selecionado, a separação entre funções de vigilante e suplente, o número de exames e salas envolvidos, o número de docentes e a média de vigilâncias por docente. Esta vista também pode ser impressa ou guardada em PDF e respeita igualmente o filtro por docente selecionado.

O botão **Enviar serviço por email** envia uma mensagem individual a cada docente com vigilâncias no período consultado através de SMTP. O envio respeita o filtro por docente e ignora docentes sem email registado. Na área **Configurações de email**, indique o servidor, a porta, a segurança da ligação, o utilizador, a palavra-passe e o remetente. **Testar ligação** valida a ligação e autenticação SMTP sem enviar uma mensagem. O envio pode ser ativado ou desativado globalmente. Configure `EMAIL_SETTINGS_ENCRYPTION_KEY` no ambiente do servidor antes de guardar uma palavra-passe; mantenha esta chave estável entre reinícios, pois cifra a palavra-passe na base de dados. As portas mais comuns são 587 com STARTTLS e 465 com TLS direto.

### Distribuição de vigilâncias

#### Distribuição automática

Na distribuição automática, o sistema privilegia os docentes sem cargo. Quando não há docentes elegíveis sem cargo, recorre aos cargos de maior ordem. Dentro desse grupo prioritário, seleciona quem tem **menos vigilâncias realizadas no total**; em caso de empate, o desempate é aleatório. Todas as regras de elegibilidade e validação são respeitadas. Para cada exame, o processo é:

1. Identifica todas as salas associadas ao exame
2. Para cada sala, determina as funções em falta (`vigilante_1`, `vigilante_2`, `suplente`)
3. Filtra os professores elegíveis (disponíveis, sem conflitos, sem pertencer ao mesmo grupo disciplinar)
4. Seleciona primeiro docentes sem cargo; na sua indisponibilidade, seleciona os de maior ordem de cargo e, dentro desse grupo, quem tem menos vigilâncias realizadas
5. Em exames com **EE**, garante que um dos vigilantes de cada sala pertença ao **grupo 910**
6. Preserva as vigilâncias já existentes — apenas preenche as funções em falta

Ao editar um exame que já tenha salas ou vigilâncias atribuídas, a aplicação volta a validar a disponibilidade dos docentes, o grupo disciplinar, os conflitos de sala/docente e a regra EE antes de guardar as alterações.

#### Distribuição manual

Na atribuição manual, as salas mostram as funções ocupadas e a lista de docentes exclui os indisponíveis. Os conflitos são validados no servidor e ficam registados no Dashboard.

### 🧠 Regras de atribuição de vigilâncias

Todas as seguintes regras são validadas tanto na distribuição automática como na manual, no servidor:

#### Estrutura por sala
- Cada sala pode ter **2 vigilantes** (`vigilante_1`, `vigilante_2`) e **1 suplente**
- Cada função (`vigilante_1`, `vigilante_2`, `suplente`) só pode ser atribuída **uma vez por sala**
- Um professor **não pode ser atribuído a duas funções diferentes na mesma sala**

#### Regra do grupo disciplinar
- Professores do **mesmo grupo disciplinar do exame não podem ser atribuídos como vigilantes**
- **Exceção:** professores do **grupo 910** são sempre elegíveis, mesmo que pertençam ao mesmo grupo disciplinar do exame

#### Regra EE (Educação Especial)
- Em **exames com EE**, **um dos dois vigilantes de cada sala tem de pertencer ao grupo 910**
- Se ambos os vigilantes estiverem preenchidos e nenhum pertencer ao grupo 910, a atribuição é rejeitada com a mensagem: *"Num exame com EE, um dos vigilantes de cada sala tem de pertencer ao grupo 910."*
- Na distribuição automática, o sistema garante que um vigilante por sala seja do grupo 910 antes de preencher as restantes funções

#### Conflito de período oposto no mesmo dia
- Um professor **não pode estar em períodos opostos no mesmo dia** (manhã vs tarde)
- Se um exame começa antes das 12:00 (manhã) e o professor já tem vigilância noutro exame a partir das 12:00 (tarde) no mesmo dia, há conflito (e vice-versa)
- Esta regra aplica-se tanto na atribuição manual como na distribuição automática

#### Disponibilidade do professor
- Professores marcados como **indisponíveis** (`disponivel === 0`) não podem ser atribuídos
- Professores com **indisponibilidades registadas** para a data, exame ou período em causa também são excluídos
- As indisponibilidades podem ser registadas por dia completo, por período (manhã/tarde) ou por exame específico

#### Preservação de vigilâncias existentes
- Na distribuição automática, as **vigilâncias já existentes são preservadas** — o sistema apenas preenche as **funções em falta** (`funcoesEmFalta`)
- As funções que já têm professor atribuído **não são sobrescritas**

#### Conflito de sala em horários coincidentes
- As salas não podem ser atribuídas a exames com o **mesmo horário**
- O mesmo professor não pode estar em salas com horários coincidentes

#### Distribuição equilibrada
- A distribuição automática contabiliza todas as vigilâncias já realizadas por cada docente
- São selecionados primeiro os docentes elegíveis sem cargo; se não existirem, os de maior ordem de cargo
- Dentro do grupo prioritário, é selecionado o docente com menos vigilâncias realizadas
- Quando vários docentes têm a mesma carga, o desempate é aleatório (Fisher-Yates)
- Todas as regras de elegibilidade e validação continuam a ser aplicadas integralmente
## 🔧 Personalização

A porta padrão da aplicação é 3000. Para alterar a porta, edita a variável PORT no ficheiro server.js.

O cabeçalho utiliza o ficheiro `public/logo-escola.png`. Substitui esse ficheiro pelo logotipo oficial da escola para atualizar a imagem em todo o sistema.

## 📁 Dados

Os dados são guardados localmente em SQLite no ficheiro vigilancias.db, que é criado automaticamente na primeira execução.

## ✅ Fluxo recomendado de uso

1. Criar ou importar professores
2. Definir a disponibilidade e as indisponibilidades dos professores
3. Definir cargos
4. Registar salas
5. Criar exames
6. Associar salas aos exames
7. Distribuir vigilâncias automaticamente ou ajustar manualmente
8. Consultar listagens diárias e imprimir/guardar em PDF
9. Consultar estatísticas gerais e eventuais conflitos no Dashboard

## 📌 Notas

Este projeto foi pensado para uso na gestão operacional de vigilâncias em contexto escolar e pretende reduzir o esforço de atribuição, evitando erros recorrentes de sobreposição e incompatibilidades.
