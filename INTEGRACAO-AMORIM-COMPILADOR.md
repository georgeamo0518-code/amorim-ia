# Integração Amorim IA → Amorim Compilador

Esta atualização adiciona um fluxo de entrega de projetos para o Amorim Compilador sem criar outro backend ou trocar o provedor/modelo do Amorim IA.

## Como funciona

1. Quando o usuário pedir para criar um app/site/projeto para o Amorim Compilador, a IA pode emitir blocos internos `projeto` com caminho e conteúdo completo de cada arquivo.
2. O modo autônomo executa esses blocos e mantém os arquivos na tarefa atual.
3. Ao concluir, o navegador empacota os arquivos em ZIP usando JSZip (a mesma biblioteca já usada pelo site para ler ZIPs).
4. O usuário baixa o ZIP e, no Amorim Compilador, usa **Importar ZIP**. O compilador recebe a estrutura original de diretórios.

## Limites de segurança

- Caminhos absolutos, `..`, segmentos vazios e caminhos Windows com unidade são rejeitados.
- Limite de 150 arquivos por tarefa.
- Limite de 2 MB de conteúdo textual por tarefa.
- O ZIP é criado no navegador; nenhuma chave de provedor é enviada ao aplicativo Android.
- O fluxo não declara que o APK foi compilado/testado. Isso continua sendo responsabilidade do build real no Compilador.

## Publicação

Substitua os arquivos `app.js`, `app2.js` e `index.html` no repositório já conectado à Vercel e faça o deploy normal do projeto existente. Não crie outro projeto Vercel e não altere variáveis secretas ou o endpoint `/api/chat`.
