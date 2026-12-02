/// <reference path="../pb_data/types.d.ts" />

// Admin-only tracking flag on quote requests. Empty means "new", so existing
// and freshly submitted requests need no backfill.
//
// Not `hidden`: quote_requests already has listRule/viewRule = null, so only
// superusers can read any of it, and the public quote form creates records
// directly (anonymous) — keeping the field non-hidden avoids any hidden-field
// restriction on the create rule that would block real submissions.
// The create rule only forbids the public from setting the flag.

migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("quote_requests");
    if (!collection.fields.getByName("flag")) {
      collection.fields.add(
        new SelectField({
          name: "flag",
          maxSelect: 1,
          values: ["new", "seen", "replied", "quoted", "won", "cancelled"],
        }),
      );
    }
    collection.createRule = "@request.body.flag:isset = false";
    app.save(collection);
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("quote_requests");
    if (collection.fields.getByName("flag")) {
      collection.fields.removeByName("flag");
    }
    collection.createRule = "";
    app.save(collection);
  },
);
