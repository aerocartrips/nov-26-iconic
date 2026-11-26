/// <reference path="../pb_data/types.d.ts" />

// Admin-only tracking flag on orders, independent of the payment `status`.
// Empty means "new" (existing and freshly created orders), so no backfill.
// `hidden` keeps it out of customer API responses (only superusers see it);
// writes happen only through the superuser API, and the create rule blocks a
// public client from setting the flag when it creates an order.

migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("orders");
    if (!collection.fields.getByName("flag")) {
      collection.fields.add(
        new SelectField({
          name: "flag",
          hidden: true,
          maxSelect: 1,
          values: ["new", "pending", "successful", "delivered", "complete", "canceled"],
        }),
      );
    }
    collection.createRule = "@request.body.flag:isset = false";
    app.save(collection);
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("orders");
    if (collection.fields.getByName("flag")) {
      collection.fields.removeByName("flag");
    }
    collection.createRule = "";
    app.save(collection);
  },
);
