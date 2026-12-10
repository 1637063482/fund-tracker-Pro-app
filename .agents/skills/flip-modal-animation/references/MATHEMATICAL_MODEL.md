# Mathematical Model: FLIP Spatial Inversion & Geometry

This document details the spatial coordinate mathematics, scaling functions, and transformation matrices used in the FLIP Modal Animation engine.

---

## 1. Coordinate Spaces & Centering

In modern CSS layout, modal dialogs are positioned centrally in the viewport using CSS Grid/Flexbox:

```css
.modal-overlay {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
}
```

This places the modal panel's rest state at viewport center $(cx, cy)$:

$$cx = \frac{W_{\text{viewport}}}{2}, \quad cy = \frac{H_{\text{viewport}}}{2}$$

When the user interacts with a trigger element (such as a card or button), `element.getBoundingClientRect()` yields:
$$\text{Rect} = \{ \text{left}, \text{top}, \text{right}, \text{bottom}, \text{width}, \text{height} \}$$

The geometric center of the trigger element $(bx, by)$ is:

$$bx = \text{Rect.left} + \frac{\text{Rect.width}}{2}$$
$$by = \text{Rect.top} + \frac{\text{Rect.height}}{2}$$

---

## 2. Inversion Vectors (First ➔ Last)

Under FLIP:
- **First**: Trigger element center $(bx, by)$ and size.
- **Last**: Target dialog rest position at $(cx, cy)$ with scale $= 1$.
- **Invert**: The translation vector $(\Delta x, \Delta y)$ that moves the dialog from its natural center to the trigger's center:

$$\Delta x = bx - cx$$
$$\Delta y = by - cy$$

Applying `transform: translate(Δx px, Δy px)` shifts the modal panel so that its center aligns with the trigger element's center.

---

## 3. Scale Factor & Aspect Ratio Morphing

A common error in naive FLIP is non-uniform scaling:

$$s_x = \frac{\text{Rect.width}}{W_{\text{modal}}}, \quad s_y = \frac{\text{Rect.height}}{H_{\text{modal}}}$$

While mathematically mapping the outer boundary, non-uniform scaling ($s_x \neq s_y$) distorts fonts, icons, borders, and images inside the dialog during the transition.

### Uniform Morph Scale

To avoid visual distortion, our engine uses an adaptive uniform scale $s$:

$$\text{rawScale} = \frac{\text{Rect.width}}{600}$$
$$s = \text{clamp}(\text{rawScale}, 0.3, 0.5)$$

Where:
- $600\text{px}$ represents the standard target modal width baseline.
- Upper bound $0.5$: Prevents large triggers (e.g. full-width cards) from starting too large.
- Lower bound $0.3$: Prevents small icons/buttons from shrinking the dialog into an imperceptible point.

$$\text{Transform}_{\text{start}} = \text{translate}(\Delta x \text{ px}, \Delta y \text{ px}) \; \text{scale}(s)$$
$$\text{Transform}_{\text{end}} = \text{translate}(0, 0) \; \text{scale}(1)$$

---

## 4. Transform Origin

Because the modal is placed at viewport center and the inversion vector $\Delta x, \Delta y$ is measured between the geometric centers, the `transform-origin` must remain at the center:

```css
transform-origin: center center; /* default 50% 50% */
```

This guarantees:
1. Scaling expands symmetrically outwards in all directions.
2. The translation vector precisely tracks the center-to-center offset.

---

## 5. In-Flight Computed Style Capture Math

When an animation is interrupted mid-flight at timestamp $t$, the browser has rendered an interpolated CSS transform matrix:

$$\text{matrix}(a, b, c, d, e, f) \quad \text{or} \quad \text{matrix3d}(\dots)$$

Instead of parsing complex 3D rotation and shear matrices, the engine directly captures the serialized matrix string via:

```javascript
const computed = window.getComputedStyle(panelElement);
const currentTransform = computed.transform; // e.g., "matrix(0.72, 0, 0, 0.72, -120.4, 45.2)"
const currentOpacity = computed.opacity;     // e.g., "0.85"
```

This string is valid CSS and can be directly passed as keyframe 0 in the new reverse animation, ensuring exact $C^0$ positional continuity.
