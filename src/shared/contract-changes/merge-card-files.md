Adds optional `files` to a saved change story and to the staged story `inf:work:prepare-change` and `inf:work:show-merge-card` carry (`presentationFileSchema`): the files its merge card offers to save, each a card file's reference with the version its bytes come from and, for a file in the change, its project path.
Adds an optional `origin` to a card's file (`cardFileSchema`): `change`, `made` or `earlier`, what a merge card's file row says beside the version the card offers.
A desktop view whose hello does not list the change reads cards strictly, so a home leaves `origin` out of the files it sends there, and such a view draws the row without those words.
A phone ignores the field.
A computer that runs work refuses a story with files before sending it to a home whose welcome does not list the change, whose strict story schema would refuse the whole story.
