# ca-plant-list

This module contains tools and data for producing files to create a set of static HTML pages with information about plants growing in the wild in areas of California.

While this is primarily meant as a dependency for other projects building static sites of CA plants, the default config will let you build a site:

```zsh
# Install node dependencies
npm install

# Build the site
npx ca-plant-list
```

static .html and supporting files will be in the `public` directory

---

You can even build an ebook!

```zsh
npx ca-plant-list
```

The ebook will be at `output/ebplants.epub`

## Usage

```zsh
npm i --save @ca-plant-list/ca-plant-list
```
