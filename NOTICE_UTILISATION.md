# Notice d’utilisation

## Importer une liste depuis Excel

1. Dans **Liste bobines**, lancez l’import et choisissez un fichier Excel valide (`.xlsx` ou `.xls`).
2. Dans **Préparer l’import**, choisissez une liste existante ou créez-en une nouvelle en renseignant son nom et son alias.
3. Dans les en-têtes du tableau, sélectionnez les bonnes correspondances, notamment **Référence** et **Poids**. Cochez les colonnes à afficher et à importer.
4. Décochez les lignes inutiles. Cliquez sur **Vérifier** pour contrôler les lignes et colonnes retenues, puis sur **Importer** pour confirmer.

## Choisir la liste pour le chargement

Dans **Liste bobines**, cochez **Pour le chargement** sur la liste à utiliser. Seules les bobines des listes cochées seront disponibles dans **Chargement**.

## Créer un wagon

1. Ouvrez **Chargement** et sélectionnez une rame. Si aucune rame n’est sélectionnée, **Rame 1** est choisie par défaut lorsqu’elle est disponible.
2. Cliquez sur **Ajouter wagon** et saisissez le numéro valide du wagon. Le champ **tare** apparaît ensuite ; le champ **maxi** apparaît quand la tare est valide.
3. La tare doit être comprise entre **16 et 24 tonnes** (ou **16 000 à 24 000 kg**). La charge utile doit être supérieure à 0 et ne peut pas dépasser **80 tonnes** (ou **80 000 kg**). Les champs de création acceptent au maximum 5 caractères.
4. Cliquez sur **Valider wagon**. Le wagon apparaît dans le chargement.

## Modifier un wagon

Dans **Chargement**, cliquez sur l’icône stylo bleue du wagon pour modifier sa tare ou sa charge utile. Dans **Liste wagons**, utilisez le bouton d’édition du wagon ; les champs de tare et de charge utile y acceptent jusqu’à 6 caractères. Les valeurs de charge utile restent limitées à 80 tonnes.

## Déplacer une bobine déjà chargée

Une bobine déjà affectée à un wagon apparaît en rouge gras dans le champ de recherche. Cliquez sur le bouton rouge **Forcer** pour ouvrir la confirmation, puis choisissez **Oui** pour déplacer la bobine ou **Non** pour annuler.

## Restaurer une rame

Les noms de rames actives doivent être uniques. Si le nom d’une rame restaurée est déjà utilisé, elle est renommée avec le suffixe **RESTAUREE** (et un numéro si ce nom est également pris).

## Importer des wagons

1. Ouvrez **Liste wagons**, puis choisissez **Import Excel** pour un fichier `.xlsx`, `.xls` ou `.csv`, ou **Import PDF** pour un PDF contenant du texte sélectionnable.
2. Pour Excel, dans **Préparer l’import**, cochez les lignes à conserver et associez les colonnes **N° du Véhicule/UTI**, **Rang** et **Masse brute (t)**.
3. Pour PDF, les lignes sont extraites automatiquement : le premier nombre est le rang du wagon, suivi du numéro Véhicule/UTI ; les champs intermédiaires sont ignorés et la masse brute est importée comme tare. Aucune sélection de lignes ou colonnes n’est nécessaire.
4. Cliquez sur **Vérifier**, puis sur **Importer**. Les wagons sont enregistrés selon leur rang dans une nouvelle rame **Desserte du JJ-MM**. Si l’import est fait par **bob0**, la desserte reste disponible sans propriétaire dans **Dessertes** ; le premier utilisateur qui la choisit en devient propriétaire et l’application ouvre **Chargement** sur cette rame. Pour les autres comptes, l’import ouvre directement **Chargement** sur la rame de l’utilisateur. La tare doit respecter la plage admise de 16 à 24 tonnes.
5. L’import PDF ne fait pas de reconnaissance optique : les tableaux numérisés sans texte sélectionnable ne sont pas pris en charge.

## Charger des bobines

1. Dans le wagon, recherchez une bobine par sa référence et sélectionnez-la.
2. Vérifiez le nom et l’alias affichés, puis cliquez sur **Ajouter**.
3. Si le couple nom + alias diffère de ceux des bobines déjà dans le wagon, un avertissement demande confirmation.
4. Une bobine trop lourde pour le wagon reste visible dans les résultats, mais ne peut pas y être ajoutée. Le message indique les autres wagons sélectionnés qui ont assez de capacité, s’il y en a.

