# Master Download Manager

Gerenciador de downloads multi-conexao para Windows inspirado no **Internet Download Manager (IDM)**, construido com **TypeScript**, **Node.js**, **Electron** e **React**.

## Funcionalidades

- **Motor Multi-Conexao (`src/core/`):**
  - Divisao do arquivo em segmentos paralelos via HTTP `Range` requests (ate 16 conexoes).
  - Pausa e retomada persistentes em disco (`.mdm.json` + `.part.*`), preservando o progresso mesmo apos fechar o app.
  - Fallback automatico para 1 conexao quando o servidor nao suporta `Range` ou `HEAD`.
  - Suporte a autenticacao Basic (usuario e senha), `User-Agent` customizado, redirecionamentos e retentativas automaticas.
  - Fila de downloads com controle de downloads simultaneos (`Iniciar fila` / `Parar fila`).
  - Organizacao automatica por categorias (*Compactados*, *Documentos*, *Musica*, *Programas*, *Video*, *Geral*).
- **Interface Desktop Windows (`src/electron/` + `src/renderer/`):**
  - Barra de menus e barra de ferramentas estilo IDM.
  - Arvore de categorias lateral e tabela com progresso, velocidade e tempo restante (ETA) em tempo real.
  - Janela de detalhes com barra de progresso por segmento paralelo.
  - **Bandeja do sistema (System Tray)** no Windows e **monitoramento de Clipboard** para capturar URLs copiadas.
  - Painel de integracao com navegadores (**Chrome, Microsoft Edge, Mozilla Firefox, Opera, Opera GX e Brave**).
- **Extensao de Navegador (`browser-extension/`):**
  - Extensao Manifest V3 para Chrome, Edge, Opera, Opera GX, Brave e Firefox.
  - Interceptacao de downloads e menu de contexto *"Baixar com Master Download Manager"*.

## Como executar em desenvolvimento

```powershell
npm install
npm start
```

## Testes automatizados

```powershell
npm test
```

## Gerar instalador Windows (.exe)

```powershell
npm run dist
```

Os executaveis (instalador NSIS e versao portatil) serao gerados na pasta `release/`.

## Ativar extensao nos navegadores

1. Abra o **Master Download Manager** (`npm start` ou pelo `.exe` instalado).
2. Clique em **Opcoes** -> aba **Geral**.
3. Na secao **Capturar downloads nos seguintes navegadores**, clique em **Ativar extensao** no navegador desejado e carregue a pasta `browser-extension`.
