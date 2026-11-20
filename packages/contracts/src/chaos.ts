import { z } from "zod";

export const uiShiftParamsSchema = z.strictObject({
  region: z.enum(["filters", "product_actions", "cart_summary"]),
  variant: z.enum(["moved", "collapsed", "reordered"]),
});

export const networkStormParamsSchema = z.strictObject({
  endpoint: z.enum(["coupon", "cart_add", "checkout"]),
  occurrence: z.number().int().positive(),
  mode: z.enum(["http_503", "abort", "delay_2000"]),
});

export const stateMutationParamsSchema = z
  .strictObject({
    kind: z.enum(["stock_zero", "price_set"]),
    sku: z.string().min(1),
    value: z.number().int().nonnegative(),
  })
  .superRefine((params, ctx) => {
    if (params.kind === "stock_zero" && params.value !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "stock_zero requires value 0",
        path: ["value"],
      });
    }
    if (params.kind === "price_set" && params.value <= 0) {
      ctx.addIssue({
        code: "custom",
        message: "price_set requires a positive price",
        path: ["value"],
      });
    }
  });

export const popupAmbushParamsSchema = z.strictObject({
  id: z.string().min(1),
  headline: z.string().min(1).max(80),
  dismissLabel: z.string().min(1).max(24),
});

export const modifierParamsSchema = z.union([
  uiShiftParamsSchema,
  networkStormParamsSchema,
  stateMutationParamsSchema,
  popupAmbushParamsSchema,
]);

export const triggerSchema = z.union([
  z.strictObject({
    type: z.literal("onAction"),
    n: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal("onEvent"),
    event: z.string().min(1),
    n: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal("onNavigation"),
    n: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal("onRequest"),
    endpoint: z.string().min(1),
    n: z.number().int().positive(),
  }),
]);
export type Trigger = z.infer<typeof triggerSchema>;

const instanceBase = {
  id: z.string().min(1),
  trigger: triggerSchema,
  guaranteed: z.boolean().optional(),
};

export const chaosInstanceSchema = z.union([
  z.strictObject({
    ...instanceBase,
    modifier: z.literal("ui_shift"),
    params: uiShiftParamsSchema,
  }),
  z.strictObject({
    ...instanceBase,
    modifier: z.literal("network_storm"),
    params: networkStormParamsSchema,
  }),
  z.strictObject({
    ...instanceBase,
    modifier: z.literal("state_mutation"),
    params: stateMutationParamsSchema,
  }),
  z.strictObject({
    ...instanceBase,
    modifier: z.literal("popup_ambush"),
    params: popupAmbushParamsSchema,
  }),
]);
export type ChaosInstance = z.infer<typeof chaosInstanceSchema>;

export const chaosSchema = z
  .strictObject({
    mode: z.enum(["none", "scripted", "adaptive"]),
    budget: z.number().int().nonnegative(),
    instances: z.array(chaosInstanceSchema),
  })
  .superRefine((chaos, ctx) => {
    const instanceIds = new Set<string>();
    const popupIds = new Set<string>();

    chaos.instances.forEach((instance, index) => {
      if (instanceIds.has(instance.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate chaos instance id "${instance.id}"`,
          path: ["instances", index, "id"],
        });
      }
      instanceIds.add(instance.id);

      if (instance.modifier === "popup_ambush") {
        if (popupIds.has(instance.params.id)) {
          ctx.addIssue({
            code: "custom",
            message: `Duplicate popup id "${instance.params.id}"`,
            path: ["instances", index, "params", "id"],
          });
        }
        popupIds.add(instance.params.id);
      }
    });

    if (chaos.mode === "none") {
      if (chaos.instances.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: "chaos.mode none cannot declare instances",
          path: ["instances"],
        });
      }
      if (chaos.budget !== 0) {
        ctx.addIssue({
          code: "custom",
          message: "chaos.mode none requires budget 0",
          path: ["budget"],
        });
      }
    }

    const guaranteed = chaos.instances.filter(
      (instance) => instance.guaranteed === true,
    );
    if (guaranteed.length > chaos.budget) {
      ctx.addIssue({
        code: "custom",
        message: "chaos.budget must cover every guaranteed instance",
        path: ["budget"],
      });
    }

    chaos.instances.forEach((instance, index) => {
      if (instance.guaranteed !== true) {
        return;
      }

      if (chaos.mode !== "adaptive") {
        ctx.addIssue({
          code: "custom",
          message: "guaranteed instances require adaptive mode",
          path: ["instances", index, "guaranteed"],
        });
      }

      if (
        instance.modifier !== "popup_ambush" &&
        instance.modifier !== "network_storm"
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "only popup_ambush and network_storm instances may be guaranteed",
          path: ["instances", index, "guaranteed"],
        });
      }

      const trigger = instance.trigger;
      const isAnchor =
        trigger.type === "onEvent" &&
        trigger.n === 1 &&
        (trigger.event === "cart.item_added" ||
          trigger.event === "checkout.started");

      if (!isAnchor) {
        ctx.addIssue({
          code: "custom",
          message:
            "a guaranteed instance must use the cart.item_added or checkout.started anchor",
          path: ["instances", index, "trigger"],
        });
      }

      if (instance.modifier === "network_storm") {
        if (instance.params.endpoint !== "checkout") {
          ctx.addIssue({
            code: "custom",
            message: "a guaranteed network_storm must target checkout",
            path: ["instances", index, "params", "endpoint"],
          });
        }
        if (
          trigger.type !== "onEvent" ||
          trigger.event !== "checkout.started"
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "a guaranteed network_storm must use the checkout.started anchor",
            path: ["instances", index, "trigger"],
          });
        }
      }
    });
  });
export type ChaosConfig = z.infer<typeof chaosSchema>;
