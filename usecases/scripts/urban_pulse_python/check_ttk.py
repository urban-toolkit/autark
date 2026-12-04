#!/usr/bin/env python3
"""Check that the TTK Python wrapper computes a tiny persistence diagram."""
from topologytoolkit import ttkPersistenceDiagram
from vtkmodules.vtkCommonCore import vtkFloatArray
from vtkmodules.vtkCommonDataModel import vtkImageData


def main():
    grid = vtkImageData()
    grid.SetDimensions(3, 3, 1)
    values = vtkFloatArray()
    values.SetName('density')
    for value in (0, 0, 0, 0, 3, 0, 0, 0, 2):
        values.InsertNextValue(value)
    grid.GetPointData().SetScalars(values)
    algorithm = ttkPersistenceDiagram()
    algorithm.SetThreadNumber(1)
    algorithm.SetInputData(grid)
    algorithm.SetInputArrayToProcess(0, 0, 0, 0, 'density')
    algorithm.Update()
    diagram = algorithm.GetOutput()
    persistence = diagram.GetCellData().GetArray('Persistence')
    if diagram.GetNumberOfCells() < 1 or persistence is None:
        raise RuntimeError('TTK did not return a persistence diagram')
    print(f'TTK persistence diagram: {diagram.GetNumberOfCells()} cells; maximum persistence {persistence.GetRange()[1]:g}')


if __name__ == '__main__':
    main()
