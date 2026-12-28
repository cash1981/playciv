/**
 * Default English UI string catalog for `packages/web` (issue #467).
 *
 * Keys use flat dot-separated `<Section>.<Kind>.<Name>` identifiers so every key
 * can be searched verbatim across code and locale files. Only share `General.*`
 * keys when the semantic action is identical across languages; keep context-bound
 * short words (e.g. phase "Done" vs. popup "Done") under their feature namespace.
 *
 * Plural families use `<Base>.one` / `<Base>.other` suffixes in English; translated
 * locales (#468) may provide any `Intl.LDMLPluralRule` suffix (`zero`, `one`, `two`,
 * `few`, `many`, `other`) for `<Base>`.
 */
export const en = {
  // Shared buttons, labels, and status text
  'General.Button.Cancel': 'Cancel',
  'General.Button.Ok': 'OK',
  'General.Button.Dismiss': 'Dismiss',
  'General.Button.Reload': 'Reload',
  'General.Button.Close': 'Close',
  'General.Button.Confirm': 'Confirm',
  'General.Button.Save': 'Save',
  'General.Button.Edit': 'Edit',
  'General.Button.Delete': 'Delete',
  'General.Button.Remove': 'Remove',
  'General.Button.Undo': 'Undo',
  'General.Button.Refresh': 'Refresh',
  'General.Button.Reset': 'Reset',
  'General.Button.Back': 'Back',
  'General.Button.Next': 'Next',
  'General.Button.Prev': 'Prev',
  'General.Button.Choose': 'Choose',
  'General.Button.Send': 'Send',
  'General.Button.LoadMore': 'Load more',
  'General.Button.Create': 'Create',
  'General.Button.Open': 'Open',
  'General.Button.Join': 'Join',
  'General.Button.Reveal': 'Reveal',
  'General.Button.EndTurn': 'End turn',
  'General.Button.EndGame': 'End game',
  'General.Status.Working': 'Working …',
  'General.Status.Loading': 'Loading …',
  'General.Status.Saving': 'Saving …',
  'General.Status.Used': 'Used',
  'General.License.Apache2': 'Apache 2.0 License',
  'General.Term.HouseRules': 'House rules',
  'General.Term.Notifications': 'Notifications',
  'General.Term.DisplaySettings': 'Display settings',
  'General.Field.CharactersLeft.one': '{count} character left',
  'General.Field.CharactersLeft.other': '{count} characters left',

  // Shared game panel titles
  'Game.Panel.Draw': 'Draw',
  'Game.Panel.Chat': 'Chat',
  'Game.Panel.OtherPlayersHands': "Other players' hands",
  'Game.Panel.Battle': 'Battle',
  'Game.Panel.SocialPolicy': 'Social policy',
  'Game.Panel.Coins': 'Coins',
  'Game.Panel.Wonders': 'Wonders',
  'Game.Panel.Log': 'Log',
  'Game.Panel.Revealed': 'Revealed',

  // Shared game nouns (units, cards, stats)
  'Game.Term.Units': 'Units',
  'Game.Term.Infantry': 'Infantry',
  'Game.Term.Artillery': 'Artillery',
  'Game.Term.Mounted': 'Mounted',
  'Game.Term.Aircraft': 'Aircraft',
  'Game.Term.Buildings': 'Buildings',
  'Game.Term.CultureCards': 'Culture cards',
  'Game.Term.CultureI': 'Culture I',
  'Game.Term.CultureII': 'Culture II',
  'Game.Term.CultureIII': 'Culture III',
  'Game.Term.GreatPersons': 'Great persons',
  'Game.Term.GreatPeople': 'Great people',
  'Game.Term.Huts': 'Huts',
  'Game.Term.Villages': 'Villages',
  'Game.Term.Trade': 'Trade',
  'Game.Term.Culture': 'Culture',
  'Game.Term.Combat': 'Combat',
  'Game.Term.Army': 'Army',
  'Game.Term.Scout': 'Scout',
  'Game.Action.BuildForFree': 'Build for free',
  'Game.Action.RemoveLastStop': 'Remove last stop',
  'Game.Error.ChoiceNoLongerPossible': 'What you chose is no longer possible. Choose again.',

  // Game log
  'Log.Button.CancelAction': 'Cancel',

  // Deployed-build reload banner
  'UpdateBanner.Message': 'A new version of Playciv is available.',

  // Site footer
  'Footer.Copyright': 'Copyright © 2015–2026 by Shervin Asgari. All rights reserved.',
  'Footer.License.Prefix': 'Licensed under',
  'Footer.PayPal.Alt': 'Donate with PayPal',
  'Footer.BuyMeACoffee.Alt': 'Buy Me a Coffee',

  // About page
  'About.Heading': 'About Civilization',
  'About.Legal.Heading': 'About this project',
  'About.Legal.LicensePrefix': 'This software is licensed under the',
  'About.Legal.Trademark':
    'I do not own the trademark of Civilization the board game. That is a trademark of Fantasy Flight Games.',
  'About.Legal.Affiliation':
    'I am not affiliated with Fantasy Flight Games in any sort. I am just a fan that wanted to enable playing this game online!',
  'About.Legal.Ownership': 'To play this game, it is required that you own a copy of the board game!',
  'About.Code.Heading': 'Source code',
  'About.Code.AvailablePrefix': 'The code for this project is available in the',
  'About.Code.RepoLink': 'playciv GitHub repository',
  'About.Code.BrowsePrefix': 'You can browse the',
  'About.Code.FrontendLink': 'frontend',
  'About.Code.BackendLink': 'backend',
  'About.Code.And': 'and',
  'About.Code.EngineLink': 'game engine',
  'About.Code.BrowseSuffix': 'there.',
  'About.Credits.Heading': 'Icon credits',
  'About.Credits.Stacking': 'Stacking icon: Layer icon by riajulislam, from Magnific (Freepik)',
  'About.Credits.CombatHand': 'Combat hand size icon: Swords icon from Magnific (Freepik)',
  'About.Contact.Heading': 'Contact',
  'About.Contact.Prefix': 'You can contact me at',
} as const
