# Logo da marca

Coloque aqui o arquivo da logo com o nome exato:

```
public/assets/brand/logo.png
```

Enquanto o arquivo não existir, o sistema continua exibindo a logo original do site
espelhado. Assim que ele existir, `lib/clone.mjs` substitui automaticamente todas as
referências de marca (logo, ícone, favicon, apple-touch-icon) por este arquivo, em
todas as páginas HTML e respostas `_next/data`.
