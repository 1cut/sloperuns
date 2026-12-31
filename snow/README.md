# Snow by altitude

How deep the natural snow is in each French ski area of the app, every 300 m. `.github/workflows/snow.yml` runs `snow.mjs`
five times a day and puts the result, one small file, on the branch `snow`.

- **Source:** Météo-France's snow model, https://www.data.gouv.fr/datasets/donnees-de-modele-de-simulation-nivologique, under
  Licence Ouverte 2.0. Name the source and the date wherever the figures are shown, without suggesting that Météo-France
  backs the app. Changed here: picked by area and altitude.
- **What a figure is:** the model's depth in cm on flat ground, for a whole mountain group. Areas in the same group have the
  same figure at the same altitude. Read it as modelled natural snow, not as the snow on a prepared run.
- **How old:** the file holds the days up to yesterday. `day` says which one it is.
- **`areas.json`** says which group most of an area's runs lie in, and its lowest and highest run. Groups are Météo-France's
  outlines from November 2026 on, as published by EAWS (https://gitlab.com/eaws/eaws-regions, CC0).
- **When it goes wrong:** the run fails and the last file stays. The app has to stop showing figures that are too old.
- **Known weak spot:** the group Haute-Maurienne (Aussois, Bonneval, La Norma, Val Cenis, Valfréjus) read a third to a half
  below what the resorts reported on 30 December 2026.
- **Test:** `node --test snow/snow.test.mjs`. By hand, with a saved copy: `node snow/snow.mjs out file.csv.gz`.
