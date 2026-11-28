// Application bindings for libavoid-js 0.5.0-beta.5's native source, plus fixed routes.
#include <emscripten/bind.h>
#include <libavoid/libavoid.h>
using namespace emscripten;
using namespace Avoid;

EMSCRIPTEN_BINDINGS(m2p_avoid) {
  class_<Point>("Point").constructor<double, double>()
    .property("x", &Point::x).property("y", &Point::y);
  class_<Polygon>("Polygon").constructor<unsigned int>()
    .function("size", &Polygon::size)
    .function("at", optional_override([](const Polygon& p, unsigned i) { return p.at(i); }))
    .function("setPoint", &Polygon::setPoint);
  class_<Rectangle, base<Polygon>>("Rectangle")
    .constructor<const Point&, const Point&>();
  class_<Router>("Router").constructor<unsigned>()
    .function("processTransaction", &Router::processTransaction)
    .function("setRoutingParameter", &Router::setRoutingParameter)
    .function("setRoutingOption", &Router::setRoutingOption);
  class_<ShapeRef>("ShapeRef")
    .constructor(optional_override([](Router* r, Polygon& p) { return new ShapeRef(r, p); }), allow_raw_pointers());
  class_<ShapeConnectionPin>("ShapeConnectionPin")
    .constructor<ShapeRef*, unsigned, double, double, bool, double, unsigned>(allow_raw_pointers())
    .function("setExclusive", &ShapeConnectionPin::setExclusive);
  class_<ConnEnd>("ConnEnd")
    .constructor<const Point&>()
    .constructor<ShapeRef*, unsigned>(allow_raw_pointers());
  class_<ConnRef>("ConnRef")
    .constructor(optional_override([](Router* r, const ConnEnd& s, const ConnEnd& t) { return new ConnRef(r, s, t); }), allow_raw_pointers())
    .function("setRoutingType", optional_override([](ConnRef& c, unsigned type) { c.setRoutingType(static_cast<ConnType>(type)); }))
    .function("setHateCrossings", &ConnRef::setHateCrossings)
    .function("displayRoute", optional_override([](ConnRef& c) { return Polygon(c.displayRoute()); }))
    .function("setFixedRoute", &ConnRef::setFixedRoute)
    .function("hasFixedRoute", &ConnRef::hasFixedRoute);
  enum_<RouterFlag>("RouterFlag").value("OrthogonalRouting", OrthogonalRouting);
  enum_<ConnType>("ConnType").value("ConnType_Orthogonal", ConnType_Orthogonal);
  enum_<RoutingParameter>("RoutingParameter")
    .value("shapeBufferDistance", shapeBufferDistance)
    .value("idealNudgingDistance", idealNudgingDistance)
    .value("segmentPenalty", segmentPenalty).value("anglePenalty", anglePenalty)
    .value("crossingPenalty", crossingPenalty).value("fixedSharedPathPenalty", fixedSharedPathPenalty)
    .value("reverseDirectionPenalty", reverseDirectionPenalty).value("portDirectionPenalty", portDirectionPenalty);
  enum_<RoutingOption>("RoutingOption")
    .value("nudgeOrthogonalSegmentsConnectedToShapes", nudgeOrthogonalSegmentsConnectedToShapes)
    .value("nudgeSharedPathsWithCommonEndPoint", nudgeSharedPathsWithCommonEndPoint)
    .value("performUnifyingNudgingPreprocessingStep", performUnifyingNudgingPreprocessingStep)
    .value("nudgeOrthogonalTouchingColinearSegments", nudgeOrthogonalTouchingColinearSegments);
}
